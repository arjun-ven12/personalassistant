import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, PenTool, Camera, Mail, Megaphone, RefreshCw, ShieldCheck, X } from "lucide-react";
import { ConnectionRequestSchema, type ConnectionProvider, type ConnectionRequest } from "@alexa-control/shared";
import { ApiClientError, type ApiClient } from "./api.js";
import "./application-connections.css";

const details = {
  figma: {icon:PenTool, label:"Design", action:"Inspect file", access:"Athena checks your Figma identity and reads the name and pages of a file you select."},
  instagram: {icon:Camera,label:"Social",action:"View profile",access:"Athena reads the username of your professional Instagram account."},
  ads: {icon:Megaphone,label:"Advertising",action:"Check campaigns",access:"Athena checks access to up to 25 campaigns in the Google Ads account you select. No changes or spending."},
  gmail: {icon:Mail,label:"Email",action:"Create draft",access:"Athena requests Gmail compose permission and checks draft access. Creating a draft sends its recipient, subject and body to Gmail. Sending is disabled."},
  mailchimp: {icon:Mail,label:"Email marketing",action:"Create campaign",access:"Athena verifies your Mailchimp account. Draft creation sends the audience ID, subject, sender name and reply address."},
} satisfies Record<ConnectionProvider,{icon:typeof PenTool;label:string;action:string;access:string}>;

type Props={apiClient:ApiClient;tab:"applications"|"capabilities"|"integrations"};
export function ApplicationConnections({apiClient,tab}:Props){
  const [loginUrl,setLoginUrl]=useState("");
  const query=useQuery({queryKey:["application-connections"],queryFn:apiClient.getApplicationConnections,retry:false,refetchInterval:loginUrl?2500:30000});
  const apps=useQuery({queryKey:["applications"],queryFn:apiClient.getApplications,enabled:tab==="applications",retry:false});
  const [active,setActive]=useState<ConnectionProvider|null>(null);
  const [filter,setFilter]=useState("");
  const [manual,setManual]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [draft,setDraft]=useState<ConnectionRequest|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const password=useRef<HTMLInputElement>(null);
  const data=query.data;
  const item=data?.connections.find(row=>row.provider===active);
  const show=(provider:ConnectionProvider)=>{
    setActive(provider);setDraft(null);setMessage("");setManual(false);setLoginUrl("");
    dialog.current?.showModal();
  };
  const close=()=>{
    setActive(null);setDraft(null);setMessage("");setLoginUrl("");
    dialog.current?.close();
  };
  const submit=async(input:ConnectionRequest)=>{
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      if(input.operation==="connect" || input.operation==="signin" || "requestId" in input){
        const value=password.current?.value;
        if(!value){setMessage("Confirm your Athena password.");return;}
        if(password.current)password.current.value="";
        const challenge=await apiClient.createRecentAuthChallenge("modify_security_settings");
        await apiClient.verifyRecentPassword({challengeId:challenge.challengeId,challengeToken:challenge.challengeToken,password:value});
      }
      const result=await apiClient.useApplicationConnection(input);
      if(result.url && input.operation==="signin"){
        const url=new URL(result.url);
        const expected={gmail:"https://accounts.google.com",ads:"https://accounts.google.com",figma:"https://www.figma.com",instagram:"https://www.instagram.com",mailchimp:"https://login.mailchimp.com"};
        if(url.origin!==expected[input.provider])throw new Error("Unrecognised provider.");
        setLoginUrl(url.href);
        window.open(url.href,"_blank","noopener,noreferrer");
      }
      await query.refetch();
      setDraft(null);setMessage(result.message);
    }catch(error){
      setMessage(error instanceof ApiClientError ? error.message : "Connection unavailable. Try again.");
    }finally{setBusy(false);}
  };
  const prepare=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!item || busy)return;
    const form=event.currentTarget;
    const fields=Object.fromEntries(new FormData(form));
    const provider=item.provider;
    const operation=!item.connected?(manual?"connect":"signin"):provider==="ads"?"ads.list":provider==="figma"?"figma.file":provider==="instagram"?"instagram.profile":provider+".draft";
    const input=ConnectionRequestSchema.safeParse({operation,...(!item.connected?{provider}:{}),...fields,
      ...(operation.endsWith(".draft")?{requestId:crypto.randomUUID()}: {})});
    if(!input.success){setMessage("Check the required fields and their format.");return;}
    if("requestId" in input.data){setDraft(input.data);setMessage("");return;}
    if(input.data.operation==="connect")form.querySelectorAll<HTMLInputElement>("input[name]").forEach(field=>{field.value="";});
    void submit(input.data);
  };
  const list=data?.connections.filter(row=>[row.name,row.capability,details[row.provider].label].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  return <section className="app-connect">
    <header>
      <div><h2>{tab==="applications"?"App directory":tab==="capabilities"?"Available actions":"Connections"}</h2>
        <p>{data ? data.connections.filter(row=>row.connected).length+" connected · "+data.connections.length+" available": "Checking access…"}</p>
      </div>
      <input aria-label="Search apps" placeholder="Search apps or actions" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <button type="button" aria-label="Refresh connections" onClick={()=>void query.refetch()}><RefreshCw size={17}/></button>
    </header>
    {data?.stopped && <aside role="alert">Emergency stop is active. An authorised owner must release it in Security before connecting or running actions. You can still disconnect.</aside>}
    {query.isError && <p role="alert">Unable to load connections. Refresh to try again.</p>}
    {data && !data.connections.length && <p>Your plan has no approved connectors.</p>}
    {data?.connections.length && !list?.length ? <p>No matching applications.</p>:null}
    <div className={tab==="applications"?"connector-grid":"connector-list"}>
      {list?.map(row=>{
        const info=details[row.provider];
        const Icon=info.icon;
        return <button className="connector" type="button" key={row.provider} onClick={()=>show(row.provider)}>
          <span className="connector-icon"><Icon size={21}/></span>
          <span className="connector-name"><strong>{row.name}</strong><small>{info.label}</small></span>
          <span className={row.connected?"connector-status connected":"connector-status"}>{row.connected?<><Check size={14}/>Connected</>:"Not connected"}</span>
          <span className="connector-description">{tab==="capabilities"?row.description:info.action}</span>
          <span className="connector-link">{row.connected?"Manage":"Connect"}<ArrowRight size={15}/></span>
        </button>;
      })}
    </div>
    {tab==="applications" && !!apps.data?.length && <details><summary>Registered desktop apps · {apps.data.length}</summary>
      {apps.data.map(app=><p key={app.id}>{app.displayName} · {app.enabled?"Enabled":"Disabled"}</p>)}</details>}
    {apps.isError && <p role="alert">Desktop applications unavailable. <button type="button" onClick={()=>void apps.refetch()}>Retry</button></p>}
    <dialog ref={dialog} onCancel={close} aria-labelledby="connection-title">
      {item && <div className="connector-panel">
        <header><h2 id="connection-title">{item.name}</h2><button type="button" aria-label="Close" onClick={close}><X size={18}/></button></header>
        <p>{details[item.provider].access}</p>
        {item.connected && <p>Connected until {new Date(item.expiresAt ?? 0).toLocaleTimeString()} · {item.capability}</p>}
        {draft && "requestId" in draft ? <>
          <h3>Review unsent draft</h3>
          <dl>{Object.entries(draft).filter(([name])=>!["operation","requestId"].includes(name)).map(([name,value])=><div key={name}><dt>{name.replace(/([A-Z])/g," $1")}</dt><dd>{value}</dd></div>)}</dl>
          <label>Confirm Athena password<input type="password" autoComplete="current-password" ref={password}/></label>
          <footer><button type="button" disabled={busy} onClick={()=>setDraft(null)}>Back</button>
            <button type="button" className="primary" disabled={busy || data?.stopped} onClick={()=>void submit(draft)}>Approve and create draft</button></footer>
        </> : <form key={item.provider+String(item.connected)} onSubmit={prepare}>
          {!item.connected ? <>
            {!item.browserSignIn && <p>{item.provider==="instagram"?"Instagram sign-in requires a verified HTTPS callback.":"Browser sign-in needs an Athena app registration for this provider."}</p>}
            {item.browserSignIn && !manual && <p>Sign in on the provider’s website and approve access. Athena will connect automatically when you return.</p>}
            <button type="button" disabled={busy} onClick={()=>{setManual(!manual);setMessage("");setLoginUrl("");}}>
              {manual?"Back to browser sign-in":"Use a token or API key instead"}
            </button>
            {manual && <label>{item.provider==="figma"?"Personal token · current_user:read and file_content:read":item.provider==="mailchimp"?"API key including data centre suffix":"Access token"}<input name="token" type="password" required autoComplete="off" spellCheck={false}/></label>}
            {item.provider==="ads" && <>{manual && <label>Google Ads developer token<input name="developerToken" type="password" required autoComplete="off"/></label>}<label>Customer ID (digits only)<input name="customerId" required inputMode="numeric"/></label></>}
            {(manual || item.browserSignIn) && <label>Confirm Athena password<input ref={password} type="password" autoComplete="current-password" required/></label>}
            <small>Permission lasts up to one hour in this session. Restarting Athena disconnects the app.</small>
          </> : <>
            {item.provider==="figma" && <label>Figma file key<input name="fileKey" required placeholder="Key from the design link"/></label>}
            {item.provider==="gmail" && <label>Recipient<input name="to" type="email" required/></label>}
            {item.provider==="mailchimp" && <><label>Audience ID<input name="audienceId" required/></label><label>From name<input name="fromName" required/></label><label>Reply address<input name="replyTo" type="email" required/></label></>}
            {(item.provider==="gmail" || item.provider==="mailchimp") && <label>Subject<input name="subject" required maxLength={150}/></label>}
            {item.provider==="gmail" && <label>Message<textarea name="body" required maxLength={4000}/></label>}
          </>}
          <footer>
            {item.connected && <button type="button" disabled={busy} onClick={()=>void submit({operation:"disconnect",provider:item.provider})}>Disconnect</button>}
            <button className="primary" disabled={busy || data?.stopped || (!item.connected && !manual && !item.browserSignIn)} type="submit"><ShieldCheck size={16}/>{!item.connected?manual?"Verify and connect":"Sign in with "+(item.provider==="gmail"||item.provider==="ads"?"Google":item.name):item.provider==="gmail" || item.provider==="mailchimp"?"Review draft":details[item.provider].action}</button>
          </footer>
        </form>}
        {loginUrl && !item.connected && <a href={loginUrl} target="_blank" rel="noopener noreferrer">Open provider sign-in</a>}
        <p role="status">{busy?"Waiting for confirmation…":item.connected && loginUrl?"Connected successfully.":message}</p>
      </div>}
    </dialog>
  </section>;
}
