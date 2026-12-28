import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  BusinessActionRequestSchema, connectionProviders, IntegrationOperationRecordSchema,
  type ConnectionProvider, type ConnectionRequest,
} from "@alexa-control/shared";
import { ApiSecurityError } from "../identity/errors.js";
import { hasSensitiveMemoryContent } from "../memory/sensitive-content.js";
import { GmailBusinessProvider } from "./gmail-provider.js";
import { GoogleAdsTestProvider } from "./commercial-read-providers.js";
import type { IntegrationRegistryService } from "./service.js";

const capabilities = {
  figma: "figma.file.read", instagram: "instagram.profile.read", ads: "ads.read",
  gmail: "gmail.email.draft", mailchimp: "mailchimp.campaign.draft",
} as const;
type Connect = Extract<ConnectionRequest,{operation:"connect"}> & {oauth?:boolean|undefined;region?:string|undefined};
const storedConnection = z.object({
  operation:z.literal("connect"),provider:z.enum(connectionProviders),token:z.string().min(20).max(8192),
  developerToken:z.string().optional(),customerId:z.string().optional(),oauth:z.boolean().optional(),region:z.string().regex(/^us\d{1,3}$/).optional(),
}).strict();
type Action = Exclude<ConnectionRequest,{operation:"connect"|"disconnect"|"signin"}>;
type Scope = {ownerId:string;companyId:string;sessionId:string;requestId:string;ipAddress:string};
type Link = {payload:Buffer; expires:number; sessionId:string};
const denied = () => new ApiSecurityError(403,"CONNECTION_DENIED","Check your account permission, connection and provider access.");
const failed = () => new ApiSecurityError(422,"PROVIDER_UNAVAILABLE","The provider could not verify this request. Check its permissions and account details.");

function mailchimpHost(key:string,dc?:string) {
  const region = dc ?? /-(us\d{1,3})$/.exec(key)?.[1];
  if(!region) throw failed();
  return "https://"+region+".api.mailchimp.com/3.0";
}

export class ApplicationConnections {
  private readonly master = randomBytes(32);
  private readonly links = new Map<string,Link>();
  private readonly recent = new Map<string,number>();
  constructor(private readonly registry:IntegrationRegistryService,private readonly http:typeof fetch=fetch){}

  async list(scope:Scope, allowed:readonly ConnectionProvider[]){
    const records=await this.registry.store.listIntegrations(scope.ownerId);
    const permissions=await this.registry.store.listPermissions(scope.ownerId);
    return connectionProviders.filter(id=>allowed.includes(id)).map(provider=>{
      const record=records.find(item=>item.id===provider);
      const capability=this.registry.capabilities().find(item=>item.id===capabilities[provider]);
      if(!capability?.enabled)throw denied();
      const link=this.links.get(this.key(scope,provider));
      const connected=!!link && link.expires>Date.now() && link.sessionId===scope.sessionId &&
        record?.status==="installed" && permissions.some(p=>p.integrationId===provider && p.capabilityId===capability.id && p.state==="granted");
      return {provider,name:provider==="ads"?"Google Ads":record?.displayName??provider,
        capability:capability.name,description:provider==="ads" ? "Verify read access to a bounded list of campaigns. No budget changes." : capability.description,connected,
        expiresAt:connected && link ? new Date(link.expires).toISOString():null};
    });
  }

  private key(scope:Scope,provider:ConnectionProvider){
    return [scope.ownerId,scope.companyId,scope.sessionId,provider].join(":");
  }

  private async fetchJson(url:string,headers:Record<string,string>,body?:unknown){
    const response=await this.http(url,{headers:{...headers,"Content-Type":"application/json"},
      redirect:"error",signal:AbortSignal.timeout(12000),
      ...(body?{method:"POST",body:JSON.stringify(body)}:{})});
    if(!response.ok || !response.body)throw failed();
    const reader=response.body.getReader();
    const chunks:Buffer[]=[];
    let total=0;
    try{
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        total+=part.value.length;
        if(total>2_000_000)throw failed();
        chunks.push(Buffer.from(part.value));
      }
      return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
    }finally{await reader.cancel();}
  }

  private async verify(input:Connect){
    const headers={Authorization:(input.provider==="mailchimp" && input.oauth?"OAuth ":"Bearer ")+input.token};
    if(input.provider==="figma"){
      z.object({id:z.string().min(1)}).parse(await this.fetchJson("https://api.figma.com/v1/me",input.oauth?headers:{"X-Figma-Token":input.token}));
    }else if(input.provider==="instagram"){
      await this.profile(headers);
    }else if(input.provider==="mailchimp"){
      const data=await this.fetchJson(mailchimpHost(input.token,input.region)+"/ping",headers);
      z.object({health_status:z.string().min(1)}).parse(data);
    }else if(input.provider==="gmail"){
      const result=await this.fetchJson("https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=1&fields=resultSizeEstimate",headers);
      z.object({resultSizeEstimate:z.number().optional()}).parse(result);
    }else{
      if(!input.customerId || !input.developerToken)throw denied();
      await this.ads(input);
    }
  }

  private async profile(headers:Record<string,string>){
    const result=await this.fetchJson("https://graph.instagram.com/me?fields=user_id,username",headers);
    return z.object({username:z.string().regex(/^[\w.]{1,64}$/)}).parse(result).username;
  }

  private async ads(input:Connect){
    const action=BusinessActionRequestSchema.parse({capability:"ads.list_campaigns",
      reason:"Check authorised Google Ads campaign access.",idempotencyKey:crypto.randomUUID(),limit:25});
    const result=await new GoogleAdsTestProvider(this.http).execute(action,{companyId:null,credentialBindingId:null,
      credential:{accessToken:input.token,developerToken:input.developerToken,customerId:input.customerId}});
    if(result.outcome!=="VERIFIED")throw failed();
    return "Google Ads verified campaign access.";
  }

  private async perform(scope:Scope,request:Action,secret:Connect){
    if(request.operation==="figma.file"){
      const data=await this.fetchJson("https://api.figma.com/v1/files/"+request.fileKey+"?depth=1",secret.oauth?{Authorization:"Bearer "+secret.token}:{"X-Figma-Token":secret.token});
      const file=z.object({name:z.string().max(200),document:z.object({children:z.array(z.object({name:z.string().max(150)}))})}).parse(data);
      return file.name+" · "+file.document.children.length+" pages · "+file.document.children.slice(0,4).map(p=>p.name).join(", ");
    }
    const headers={Authorization:(secret.provider==="mailchimp" && secret.oauth?"OAuth ":"Bearer ")+secret.token};
    if(request.operation==="instagram.profile")return "Instagram · @"+await this.profile(headers);
    if(request.operation==="ads.list")return this.ads(secret);
    if(request.operation==="gmail.draft"){
      const action=BusinessActionRequestSchema.parse({capability:"email.create_draft",idempotencyKey:request.requestId,
        reason:"Create the reviewed draft.",to:[request.to],subject:request.subject,body:request.body});
      const result=await new GmailBusinessProvider(this.http).execute(action,{companyId:scope.companyId,credentialBindingId:null,credential:{accessToken:secret.token}});
      if(result.outcome!=="VERIFIED")throw failed();
      return "Gmail saved the draft. Open Drafts to review it.";
    }
    const result=await this.fetchJson(mailchimpHost(secret.token,secret.region)+"/campaigns",headers,{
      type:"regular",recipients:{list_id:request.audienceId},
      settings:{subject_line:request.subject,from_name:request.fromName,reply_to:request.replyTo},
    });
    z.object({id:z.string().min(1),status:z.literal("save")}).parse(result);
    return "Mailchimp created an unsent campaign. Open Campaigns to add content.";
  }

  async run(scope:Scope,request:Exclude<ConnectionRequest,{operation:"signin"}>,allowed:readonly ConnectionProvider[],
    oauth?:{expires:number;region?:string;recheck:()=>Promise<void>}){
    const provider= "provider" in request ? request.provider : request.operation.split(".")[0] as ConnectionProvider;
    if(!allowed.includes(provider))throw denied();
    const key=this.key(scope,provider);
    const capabilityId=capabilities[provider];
    const permission={...scope,integrationId:provider,capabilityId};
    if(request.operation==="disconnect"){
      this.links.delete(key);
      await this.registry.setPermission({...permission,grant:false});
      return "Disconnected from Athena.";
    }
    const rateKey=scope.ownerId+":"+provider;
    if((this.recent.get(rateKey)??0)>Date.now())throw new ApiSecurityError(429,"CONNECTION_RATE","Wait a few seconds before retrying.");
    const until=Date.now()+3000;
    this.recent.set(rateKey,until);
    const expire=setTimeout(()=>{if(this.recent.get(rateKey)===until)this.recent.delete(rateKey)},3000);
    expire.unref();
    const registry=this.registry;
    const capability=registry.capabilities().find(c=>c.integrationId===provider && c.id===capabilityId);
    if(!capability?.enabled)throw denied();
    if(request.operation==="connect"){
      if(provider!=="ads" && (request.customerId || request.developerToken))throw denied();
      await registry.ensureBuiltIns(scope.ownerId,scope.requestId);
      if((await registry.store.findIntegration(scope.ownerId,provider))?.status!=="installed")throw denied();
      const connection:Connect=oauth?{...request,oauth:true,...(oauth.region?{region:oauth.region}:{})}:request;
      await this.verify(connection);
      if(oauth)await oauth.recheck();
      const iv=randomBytes(12);
      const cipher=createCipheriv("aes-256-gcm",this.master,iv);
      cipher.setAAD(Buffer.from(key));
      const data=Buffer.concat([cipher.update(JSON.stringify(connection)),cipher.final()]);
      const link={payload:Buffer.concat([iv,cipher.getAuthTag(),data]),expires:Math.min(oauth?.expires??Infinity,Date.now()+3600000),sessionId:scope.sessionId};
      await registry.setPermission({...permission,grant:true});
      this.links.set(key,link);
      const timer=setTimeout(()=>{if(this.links.get(key)===link)this.links.delete(key)},Math.max(0,link.expires-Date.now()));
      timer.unref();
      return "Connected for this session.";
    }
    const link=this.links.get(key);
    const operation = request.operation === "gmail.draft" ? "email.create_draft" :
      request.operation === "ads.list" ? "ads.list_campaigns" : request.operation;
    if(!link || link.expires<=Date.now() || link.sessionId!==scope.sessionId ||
      (await registry.store.findIntegration(scope.ownerId,provider))?.status!=="installed" ||
      (await registry.store.findPermission(scope.ownerId,provider,capabilityId))?.state!=="granted" ||
      !capability.operations.includes(operation))throw denied();
    const draft="requestId" in request;
    if(draft && hasSensitiveMemoryContent(JSON.stringify(request)))throw denied();
    const digest=createHash("sha256").update(key).update(JSON.stringify(request)).digest("hex");
    const operationId = draft ? createHash("sha256").update(scope.ownerId+":"+scope.companyId+":"+provider+":"+request.requestId).digest("hex") : null;
    const id = operationId ? [operationId.slice(0,8),operationId.slice(8,12),"4"+operationId.slice(13,16),"a"+operationId.slice(17,20),operationId.slice(20,32)].join("-") : crypto.randomUUID();
    if(draft && (await registry.store.listOperations(scope.ownerId,1000)).some(previous=>previous.id===id))
      throw new ApiSecurityError(409,"DRAFT_ALREADY_REQUESTED","This draft was already requested. Check the provider before trying again.");
    const at=new Date().toISOString();
    const record=IntegrationOperationRecordSchema.parse({
      id,ownerId:scope.ownerId,integrationId:provider,capabilityId,operation,
      target:"Authorised connection",reason:"User requested "+capability.name,dryRun:false,status:"REQUESTED",
      approvalRequired:draft,policyDecision:"allow",resultSummary:"Awaiting provider response.",
      requestedAt:at,updatedAt:at,parameters:{digest},
    });
    await registry.store.saveOperation(record);
    await registry.audit({...scope,eventType:"INTEGRATION_OPERATION_REQUESTED",outcome:"SUCCESS",
      reason:"User confirmed the specific integration operation.",metadata:{provider,capabilityId,digest}});
    const decipher=createDecipheriv("aes-256-gcm",this.master,link.payload.subarray(0,12));
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(link.payload.subarray(12,28));
    const bytes=Buffer.concat([decipher.update(link.payload.subarray(28)),decipher.final()]);
    try{
      const secret=storedConnection.parse(JSON.parse(bytes.toString()));
      if(secret.operation!=="connect" || this.links.get(key)!==link || link.expires<=Date.now())throw denied();
      const message=await this.perform(scope,request,secret);
      if(message.includes(secret.token) || hasSensitiveMemoryContent(message))throw failed();
      await registry.audit({...scope,eventType:"INTEGRATION_OPERATION_COMPLETED",outcome:"SUCCESS",reason:"Provider confirmed the operation.",metadata:{provider,capabilityId,digest}});
      await registry.store.saveOperation({...record,status:"COMPLETED",updatedAt:new Date().toISOString(),resultSummary:"Provider confirmed the operation."});
      return message.slice(0,500);
    }catch{
      await registry.audit({...scope,eventType:"INTEGRATION_OPERATION_FAILED",outcome:"FAILURE",reason:"Provider response could not be verified.",metadata:{provider,capabilityId,digest}});
      await registry.store.saveOperation({...record,status:"FAILED",updatedAt:new Date().toISOString(),resultSummary:"Provider response could not be verified."});
      if(draft)throw new ApiSecurityError(502,"DRAFT_UNCERTAIN","Check drafts in the provider before attempting another creation.");
      throw failed();
    }finally{bytes.fill(0)}
  }
}
