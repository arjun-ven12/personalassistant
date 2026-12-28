import { expect, it, vi } from "vitest";
import { ConnectionRequestSchema, type ConnectionProvider } from "@alexa-control/shared";
import { InMemoryIntegrationStore } from "./store.js";
import { IntegrationRegistryService } from "./service.js";
import { ApplicationConnections } from "./application-connections.js";

function fixture(provider:ConnectionProvider, responses:unknown[]){
  const scope={ownerId:crypto.randomUUID(),companyId:crypto.randomUUID(),sessionId:crypto.randomUUID(),requestId:crypto.randomUUID(),ipAddress:"127.0.0.1"};
  const http=vi.fn<typeof fetch>();
  for(const data of responses)http.mockResolvedValueOnce(Response.json(data));
  const audit=vi.fn();
  const registry=new IntegrationRegistryService(new InMemoryIntegrationStore(),audit);
  const connections=new ApplicationConnections(registry,http);
  const secret=crypto.randomUUID()+(provider==="mailchimp"?"-us12":"");
  const run=(body:unknown)=>{
    const parsed=ConnectionRequestSchema.parse(body);
    if(parsed.operation==="signin")throw Error("Unexpected browser login.");
    return connections.run(scope,parsed,[provider]);
  };
  const connect=()=>run({operation:"connect",provider,token:secret});
  return {scope,http,audit,registry,connections,run,connect,secret};
}

it("verifies and scopes a Figma connection to the account, company and session",async()=>{
  const f=fixture("figma",[{id:"designer"},{name:"Example",document:{children:[{name:"Overview"}]}}]);
  await f.connect();
  const request=ConnectionRequestSchema.parse({operation:"figma.file",fileKey:"example"});
  if(request.operation!=="figma.file")throw Error("Invalid fixture");
  for(const field of ["ownerId","sessionId","companyId"] as const){
    await expect(f.connections.run({...f.scope,[field]:crypto.randomUUID()},request,["figma"])).rejects.toThrow();
  }
  expect(await f.connections.list(f.scope,["figma"])).toMatchObject([{connected:true}]);
  expect(JSON.stringify(f.audit.mock.calls)).not.toContain(f.secret);
  await f.run({operation:"disconnect",provider:"figma"});
  await expect(f.run(request)).rejects.toThrow();
  expect(f.http).toHaveBeenCalledTimes(1);
});

it("creates only an unsent Mailchimp draft, without exposing the credential or audience in audit",async()=>{
  vi.useFakeTimers();
  try{
    const f=fixture("mailchimp",[{health_status:"ok"},{id:"draft",status:"save"}]);
    await f.connect();
    const body={operation:"mailchimp.draft",requestId:crypto.randomUUID(),audienceId:"audience123",subject:"Launch",fromName:"Team",replyTo:"team@example.test"};
    vi.advanceTimersByTime(3100);
    await expect(f.run(body)).resolves.toContain("unsent");
    vi.advanceTimersByTime(3100);
    await expect(f.run(body)).rejects.toThrow("already requested");
    expect(f.http.mock.calls[1]?.[0]).toBe("https://us12.api.mailchimp.com/3.0/campaigns");
    expect(JSON.stringify(f.audit.mock.calls)).not.toContain("audience123");
    expect(JSON.stringify(f.audit.mock.calls)).not.toContain(f.secret);
    expect(f.http).toHaveBeenCalledTimes(2);
  }finally{vi.useRealTimers();}
});

it("reads Instagram profile and saves a Gmail draft without sending",async()=>{
  vi.useFakeTimers();
  try{
    const instagram=fixture("instagram",[{username:"sample"},{username:"sample"}]);
    await instagram.connect();
    vi.advanceTimersByTime(3100);
    expect(await instagram.run({operation:"instagram.profile"})).toContain("@sample");
    const gmail=fixture("gmail",[{resultSizeEstimate:0},{id:"draft-1"}]);
    await gmail.connect();
    vi.advanceTimersByTime(3100);
    await gmail.run({operation:"gmail.draft",requestId:crypto.randomUUID(),to:"test@example.test",subject:"Launch",body:"Hello"});
    expect(gmail.http.mock.calls[1]?.[0]).toBe("https://gmail.googleapis.com/gmail/v1/users/me/drafts");
    expect(gmail.http).toHaveBeenCalledTimes(2);
  }finally{vi.useRealTimers();}
});

it("rejects arbitrary endpoints, sends and ungranted providers",async()=>{
  const f=fixture("figma",[]);
  expect(ConnectionRequestSchema.safeParse({operation:"figma.file",fileKey:"../app"}).success).toBe(false);
  expect(ConnectionRequestSchema.safeParse({operation:"gmail.send"}).success).toBe(false);
  await expect(f.run({operation:"instagram.profile"})).rejects.toThrow();
  expect(f.http).not.toHaveBeenCalled();
});

it("uses the reviewed Google Ads campaign reader and never posts a mutation",async()=>{
  const f=fixture("ads",[[{results:[]}]]);
  await f.run({operation:"connect",provider:"ads",token:f.secret,developerToken:crypto.randomUUID(),customerId:"1234567890"});
  expect(f.http.mock.calls[0]?.[0]).toBe("https://googleads.googleapis.com/v25/customers/1234567890/googleAds:searchStream");
  expect(await f.connections.list(f.scope,["ads"])).toMatchObject([{connected:true}]);
});
