import { BrowserLogin } from "../integrations/browser-login.js";
import { ConnectionListSchema, ConnectionRequestSchema, ConnectionResultSchema, connectionProviders } from "@alexa-control/shared";
import { ApplicationConnections } from "../integrations/application-connections.js";
import { ApiSecurityError } from "../identity/errors.js";
import {
  IntegrationCapabilityListResponseSchema,
  IntegrationDashboardResponseSchema,
  IntegrationHealthResponseSchema,
  IntegrationListResponseSchema,
  IntegrationOperationListResponseSchema,
  IntegrationOperationResponseSchema,
  IntegrationPermissionListResponseSchema,
  BusinessActionRequestSchema,
  BusinessExecutionRecordSchema,
  BusinessExternalEventInputSchema,
  BusinessOperationsDashboardSchema,
} from "@alexa-control/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { ApiRouteContext } from "./context.js";
import { installCompanyRouteGuard } from "./company-guard.js";
import { companyScope } from "../companies/scope.js";

const IntegrationParametersSchema = z
  .object({ integrationId: z.string().min(3).max(120) })
  .strict();

const PermissionRequestSchema = z
  .object({
    integrationId: z.string().min(3).max(120),
    capabilityId: z.string().min(3).max(120),
    grant: z.boolean(),
  })
  .strict();
const BusinessExecutionParametersSchema = z.object({ executionId: z.string().uuid() }).strict();
const BusinessWebhookParametersSchema = z.object({ ownerId: z.string().uuid(), companyId: z.string().uuid(), integrationId: z.enum(["gmail", "crm", "support", "documents", "projects", "analytics", "github", "accounting", "payments", "ads", "commerce"]) }).strict();

export const registerIntegrationRoutes = (
  app: FastifyInstance,
  context: ApiRouteContext,
  preview = false,
) => {
  installCompanyRouteGuard(
    app,
    "/api/integrations",
    context,
    ["/api/integrations/business/webhooks/"],
  );
  const connections=new ApplicationConnections(context.integrations);
  const login=preview?new BrowserLogin(process.env):undefined;
  app.addHook("onClose",(_app,done)=>{login?.close();done();});
  const resolve=async(request:Parameters<typeof context.companyContext.get>[0])=>{
    const identity=context.security.getIdentity(request);
    const company=context.companyContext.get(request);
    const ownerId=identity.user.id;
    if(company.ownerId!==ownerId || !context.commercialBoundary)
      throw new ApiSecurityError(403,"CONNECTION_DENIED","Workspace access unavailable.");
    const permitted=await context.commercialBoundary.connectionAccess(ownerId,preview);
    return {identity,allowed:connectionProviders.filter(id=>permitted.includes(id)),
      scope:{ownerId,companyId:company.companyId,sessionId:identity.session.id,requestId:request.id,ipAddress:request.ip}};
  };
  app.get("/api/integrations/connections",{preHandler:[context.security.requireAuthentication]},async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    const {scope,allowed}=await resolve(request);
    return ConnectionListSchema.parse({stopped:await context.emergencyStopActive(),connections:(await connections.list(scope,allowed)).map(item=>({...item,browserSignIn:login?.available(item.provider)??false}))});
  });
  app.post("/api/integrations/connections",{
    preHandler:[context.security.requireAuthentication,context.security.requireTrustedOrigin,context.security.requireCsrf],
    bodyLimit:24576,config:{rateLimit:{max:20,timeWindow:60000}},
  },async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    const {scope,allowed,identity}=await resolve(request);
    const parsed=ConnectionRequestSchema.safeParse(request.body);
    if(!parsed.success)throw new ApiSecurityError(400,"INVALID_CONNECTION","Check all required fields and permissions.");
    const action=parsed.data;
    if(action.operation!=="disconnect" && await context.emergencyStopActive())
      throw new ApiSecurityError(403,"EMERGENCY_STOP","Emergency stop is active.");
    if(action.operation==="connect" || action.operation==="signin" || "requestId" in action)
      await context.securityState.consumeGrant(identity,"modify_security_settings");
    try {
      const loginKey=[scope.ownerId,scope.companyId,scope.sessionId,"provider" in action?action.provider:""].join(":");
      if(action.operation==="connect" || action.operation==="disconnect")login?.cancel(loginKey);
      if(action.operation==="signin"){
        if(!login || !allowed.includes(action.provider) || request.ip!=="127.0.0.1")
          throw new ApiSecurityError(403,"SIGN_IN_UNAVAILABLE","Browser sign-in requires a configured local provider.");
        const company=context.companyContext.get(request);
        const recheck=async()=>{
          const session=await context.identity.store.findSessionById(scope.sessionId);
          if(!session || session.userId!==scope.ownerId || session.revokedAt ||
            Date.parse(session.idleExpiresAt)<=Date.now() || Date.parse(session.absoluteExpiresAt)<=Date.now() ||
            await context.emergencyStopActive() ||
            !(await context.commercialBoundary?.connectionAccess(scope.ownerId,preview))?.includes(action.provider))
            throw new ApiSecurityError(403,"CONNECTION_DENIED","The connection permission expired.");
          await context.companies.resolveOwner(scope.ownerId,scope.companyId,scope.requestId,"OPERATE");
        };
        const url=await login.start(loginKey,action,grant=>companyScope.run(company,async()=>{
          await recheck();
          const {expires,region,...credential}=grant;
          const input=ConnectionRequestSchema.parse({operation:"connect",provider:action.provider,...credential});
          if(input.operation!=="connect")throw new Error("Invalid connection.");
          await connections.run(scope,input,allowed,{expires,...(region?{region}:{}),recheck});
        }));
        return ConnectionResultSchema.parse({message:"Approve access in the provider window.",url});
      }
      return ConnectionResultSchema.parse({message:await connections.run(scope,action,allowed)});
    }catch(error){
      if(error instanceof ApiSecurityError)throw error;
      throw new ApiSecurityError(422,"CONNECTION_FAILED","The provider did not verify the connection. Check access and try again.");
    }
  });
  app.get(
    "/api/integrations/business/dashboard",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return BusinessOperationsDashboardSchema.parse(await context.integrations.businessDashboard(identity.user.id));
    },
  );

  app.post(
    "/api/integrations/business/actions",
    { preHandler: [context.security.requireAuthentication, context.security.requireTrustedOrigin, context.security.requireCsrf] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return BusinessExecutionRecordSchema.parse(await context.integrations.requestBusinessAction({ ownerId: identity.user.id, body: BusinessActionRequestSchema.parse(request.body), requestId: request.id, ipAddress: request.ip }));
    },
  );

  app.post(
    "/api/integrations/business/executions/:executionId/reconcile",
    { preHandler: [context.security.requireAuthentication, context.security.requireTrustedOrigin, context.security.requireCsrf] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      const { executionId } = BusinessExecutionParametersSchema.parse(request.params);
      return BusinessExecutionRecordSchema.parse(await context.integrations.reconcileBusinessAction({ ownerId: identity.user.id, executionId, requestId: request.id, ipAddress: request.ip }));
    },
  );

  app.post("/api/integrations/business/webhooks/:ownerId/:companyId/:integrationId", async (request, reply) => {
    const { ownerId, companyId, integrationId } = BusinessWebhookParametersSchema.parse(request.params);
    const secret = process.env.BUSINESS_WEBHOOK_SECRET;
    if (!secret) return reply.code(503).send({ code: "WEBHOOK_VERIFIER_NOT_CONFIGURED", message: "Business webhook verification is not configured." });
    const body = BusinessExternalEventInputSchema.parse(request.body);
    if (body.integrationId !== integrationId || body.companyId !== companyId) return reply.code(400).send({ code: "WEBHOOK_INTEGRATION_MISMATCH", message: "The signed event does not match the company integration route." });
    const signature = z.string().regex(/^[a-f0-9]{64}$/).parse(request.headers["x-alexa-signature"]);
    const timestamp = z.string().regex(/^\d{10,16}$/).parse(request.headers["x-alexa-timestamp"]);
    return companyScope.run({ownerId,companyId,role:"OWNER",requestId:request.id},()=>context.integrations.ingestBusinessWebhook({ ownerId, body: {...body,companyId}, signature, timestamp, secret, requestId: request.id, ipAddress: request.ip }));
  });

  app.get(
    "/api/integrations/dashboard",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationDashboardResponseSchema.parse(
        await context.integrations.dashboard(identity.user.id),
      );
    },
  );

  app.get(
    "/api/integrations",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationListResponseSchema.parse(
        await context.integrations.list(identity.user.id),
      );
    },
  );

  app.get(
    "/api/integrations/capabilities",
    { preHandler: [context.security.requireAuthentication] },
    () =>
      IntegrationCapabilityListResponseSchema.parse(
        context.integrations.capabilities(),
      ),
  );

  app.get(
    "/api/integrations/health",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationHealthResponseSchema.parse(
        await context.integrations.health(identity.user.id),
      );
    },
  );

  app.get(
    "/api/integrations/permissions",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationPermissionListResponseSchema.parse(
        await context.integrations.permissions(identity.user.id),
      );
    },
  );

  app.post(
    "/api/integrations/permissions",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    async (request) => {
      const identity = context.security.getIdentity(request);
      const body = PermissionRequestSchema.parse(request.body);
      return IntegrationPermissionListResponseSchema.parse(
        await context.integrations.setPermission({
          ownerId: identity.user.id,
          integrationId: body.integrationId,
          capabilityId: body.capabilityId,
          grant: body.grant,
          requestId: request.id,
          ipAddress: request.ip,
        }),
      );
    },
  );

  app.post(
    "/api/integrations/:integrationId/disable",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    async (request) => {
      const identity = context.security.getIdentity(request);
      const { integrationId } = IntegrationParametersSchema.parse(request.params);
      return IntegrationDashboardResponseSchema.parse(
        await context.integrations.disable({
          ownerId: identity.user.id,
          integrationId,
          requestId: request.id,
          ipAddress: request.ip,
        }),
      );
    },
  );

  app.get(
    "/api/integrations/operations",
    { preHandler: [context.security.requireAuthentication] },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationOperationListResponseSchema.parse(
        await context.integrations.operations(identity.user.id),
      );
    },
  );

  app.post(
    "/api/integrations/operations",
    {
      preHandler: [
        context.security.requireAuthentication,
        context.security.requireTrustedOrigin,
        context.security.requireCsrf,
      ],
    },
    async (request) => {
      const identity = context.security.getIdentity(request);
      return IntegrationOperationResponseSchema.parse(
        await context.integrations.requestOperation({
          ownerId: identity.user.id,
          body: request.body,
          requestId: request.id,
          ipAddress: request.ip,
        }),
      );
    },
  );
};
