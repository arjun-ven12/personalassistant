import { expect,it,vi } from "vitest";
import { BrowserLogin } from "./browser-login.js";

it("requires server registrations and an Ads developer token",()=>{
  const login=new BrowserLogin({ATHENA_GOOGLE_CLIENT_ID:"test",ATHENA_GOOGLE_CLIENT_SECRET:"test"});
  expect(login.available("gmail")).toBe(true);
  expect(login.available("ads")).toBe(false);
  expect(login.available("figma")).toBe(false);
  expect(login.available("instagram")).toBe(false);
});

it("exchanges one valid callback, checks permissions and never returns provider secrets",async()=>{
  const token=crypto.randomUUID();
  const http=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({access_token:token,scope:"https://www.googleapis.com/auth/gmail.compose",expires_in:900}));
  const login=new BrowserLogin({ATHENA_GOOGLE_CLIENT_ID:"synthetic",ATHENA_GOOGLE_CLIENT_SECRET:crypto.randomUUID()},http);
  const accept=vi.fn().mockResolvedValue(undefined);
  try{
    const url=new URL(await login.start("test-session",{provider:"gmail"},accept));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.has("client_secret")).toBe(false);
    const callback=new URL(url.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code","synthetic");
    callback.searchParams.set("state","wrong");
    expect((await fetch(callback)).status).toBe(400);
    callback.searchParams.set("state",url.searchParams.get("state")!);
    const reply=await fetch(callback);
    expect(reply.status).toBe(200);
    expect(await reply.text()).not.toContain(token);
    expect(accept).toHaveBeenCalledWith(expect.objectContaining({token}));
    expect((await fetch(callback)).status).toBe(400);
    expect(http).toHaveBeenCalledTimes(1);
  }finally{login.close();}
});
