import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { z } from "zod";
import type { ConnectionProvider } from "@alexa-control/shared";
import { ApiSecurityError } from "../identity/errors.js";

const google = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  exchange: "https://oauth2.googleapis.com/token",
  prefix: "GOOGLE",
};
const providers = {
  gmail: {...google, scope:"https://www.googleapis.com/auth/gmail.compose"},
  ads: {...google, scope:"https://www.googleapis.com/auth/adwords"},
  figma:{authorize:"https://www.figma.com/oauth", exchange:"https://api.figma.com/v1/oauth/token",
    prefix:"FIGMA",scope:"current_user:read file_content:read"},
  instagram:{authorize:"https://www.instagram.com/oauth/authorize",exchange:"https://api.instagram.com/oauth/access_token",
    prefix:"INSTAGRAM",scope:"instagram_business_basic"},
  mailchimp:{authorize:"https://login.mailchimp.com/oauth2/authorize",exchange:"https://login.mailchimp.com/oauth2/token",
    prefix:"MAILCHIMP",scope:""},
};
const redirect="http://127.0.0.1:48962/auth/callback";
const random=()=>randomBytes(32).toString("base64url");
const tokenSchema=z.object({access_token:z.string().min(20).max(8192),expires_in:z.number().positive().optional(),scope:z.string().optional()});
const invalid=()=>new ApiSecurityError(403,"SIGN_IN_UNAVAILABLE","Browser sign-in is unavailable. Check the app registration.");
type Login={provider:ConnectionProvider;customerId?:string|undefined};
type Grant={token:string;expires:number;region?:string;developerToken?:string;customerId?:string|undefined};
type Attempt={expires:number;complete:(code:string)=>Promise<void>};

export class BrowserLogin {
  private server: Server | undefined;
  private readonly attempts = new Map<string,Attempt>();
  private readonly pending = new Map<string,string>();
  constructor(private readonly env:NodeJS.ProcessEnv,private readonly http:typeof fetch=fetch){}
  private config(provider:ConnectionProvider){
    const spec=providers[provider];
    const id=this.env["ATHENA_"+spec.prefix+"_CLIENT_ID"];
    const secret=this.env["ATHENA_"+spec.prefix+"_CLIENT_SECRET"];
    const developerToken=this.env.ATHENA_GOOGLE_ADS_DEVELOPER_TOKEN;
    if(!id || !secret || (provider==="ads" && !developerToken) || provider==="instagram")return;
    return {spec,id,secret,developerToken};
  }
  available(provider:ConnectionProvider){return !!this.config(provider);}
  close(){
    this.attempts.clear();
    this.pending.clear();
    this.server?.close();
    this.server=undefined;
  }
  cancel(key:string){
    const state=this.pending.get(key);
    if(state)this.attempts.delete(state);
    this.pending.delete(key);
  }
  private async listen(){
    if(this.server?.listening)return;
    const server=createServer({maxHeaderSize:16384},(req,res)=>{
      res.setHeader("Cache-Control","no-store");
      res.setHeader("Referrer-Policy","no-referrer");
      res.setHeader("Content-Type","text/plain; charset=utf-8");
      const reject=(message:string)=>{res.statusCode=400;res.end(message);};
      if(req.method!=="GET" || req.headers.host!=="127.0.0.1:48962" || !req.url?.startsWith("/auth/callback?")){
        reject("Invalid callback.");return;
      }
      const args=new URL(req.url,redirect).searchParams;
      const state=args.get("state")??"";
      const pending=this.attempts.get(state);
      if(!pending || pending.expires<Date.now() || args.getAll("state").length!==1){
        reject("This connection has expired. Start again in Athena.");return;
      }
      this.attempts.delete(state);
      if(args.has("error")){reject("Permission was declined. Return to Athena.");return;}
      const code=args.get("code");
      if(!code || code.length>4096 || args.getAll("code").length!==1){reject("Invalid sign-in response.");return;}
      void pending.complete(code).then(()=>res.end("Connected. Return to Athena to review your permissions."))
        .catch(()=>reject("Connection could not be verified. Check the provider permissions and your Athena session."));
    });
    server.requestTimeout=10000;
    server.headersTimeout=10000;
    server.maxConnections=10;
    await new Promise<void>((resolve,reject)=>{
      server.once("error",reject);
      server.listen(48962,"127.0.0.1",resolve);
    });
    this.server=server;
  }
  async start(key:string, input:Login, accept:(grant:Grant)=>Promise<void>){
    const {provider,customerId}=input;
    const registration=this.config(provider);
    if(!registration || (provider==="ads")!==!!customerId || this.attempts.size>=20)throw invalid();
    await this.listen();
    const {spec,id,secret,developerToken}=registration;
    this.cancel(key);
    const state=random(),verifier=random();
    this.pending.set(key,state);
    const pkce=provider==="figma" || provider==="ads" || provider==="gmail";
    const params=new URLSearchParams({client_id:id,redirect_uri:redirect,response_type:"code",state});
    if(spec.scope)params.set("scope",spec.scope);
    if(pkce){
      params.set("code_challenge_method","S256");
      params.set("code_challenge",createHash("sha256").update(verifier).digest("base64url"));
    }
    if(provider==="gmail" || provider==="ads")params.set("prompt","select_account");
    this.attempts.set(state,{expires:Date.now()+300000,complete:async code=>{
      const body=new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:redirect});
      const headers:Record<string,string>={"Content-Type":"application/x-www-form-urlencoded"};
      if(provider==="figma")headers.Authorization="Basic "+Buffer.from(id+":"+secret).toString("base64");
      else {body.set("client_id",id);body.set("client_secret",secret);}
      if(pkce)body.set("code_verifier",verifier);
      const response=await this.http(spec.exchange,{method:"POST",headers,body,redirect:"error",signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw invalid();
      const result=tokenSchema.parse(await response.json());
      if(result.scope && spec.scope && !spec.scope.split(" ").every(s=>result.scope?.split(/[ ,]+/).includes(s)))throw invalid();
      let region:string|undefined;
      if(provider==="mailchimp"){
        const info=await this.http("https://login.mailchimp.com/oauth2/metadata",{headers:{Authorization:"OAuth "+result.access_token},redirect:"error",signal:AbortSignal.timeout(10000)});
        if(!info.ok)throw invalid();
        region=z.object({dc:z.string().regex(/^us\d{1,3}$/)}).parse(await info.json()).dc;
      }
      if(this.pending.get(key)!==state)throw invalid();
      await accept({token:result.access_token,expires:Date.now()+Math.min(result.expires_in??3600,3600)*1000,
        ...(region?{region}:{}),...(provider==="ads" && developerToken && customerId?{developerToken,customerId}:{})});
    }});
    const timer=setTimeout(()=>{if(this.pending.get(key)===state)this.cancel(key)},300000);
    timer.unref();
    return spec.authorize+"?"+params.toString();
  }
}
