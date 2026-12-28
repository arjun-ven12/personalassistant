import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ShieldCheck, X } from "lucide-react";
import "./model-connections.css";

export function SharingNotice({onClose,onConfirm,project,model}:{
  onClose:()=>void;
  onConfirm?:(password:string)=>void;
  project?:string;
  model?:string;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const password=useRef<HTMLInputElement>(null);
  const [consent,setConsent]=useState(false);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>element?.close();
  },[]);
  return <dialog ref={dialog} className="ath-sharing" aria-labelledby="sharing-title" onCancel={onClose}>
    <header><ShieldCheck size={22}/><button aria-label="Close" type="button" onClick={onClose}><X size={19}/></button></header>
    <h2 id="sharing-title">{project?"Share this project with ChatGPT?":"Where your AI requests go"}</h2>
    {project ? <>
      <p><strong>{project}</strong> · {model}</p>
      <p>OpenAI will receive your build request, task instructions and relevant project context. As work progresses this can include file names, source code, diffs, test output and error messages.</p>
      <p>Only this new project is covered. Athena sends no API keys or account passwords in the prompt. Review your request for confidential information before continuing.</p>
      <p>Each agent request can use your ChatGPT plan allowance or credits and an Athena usage unit. Disconnecting ChatGPT stops future requests. It cannot recall data already sent.</p>
      <label className="ath-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>Allow ChatGPT to process this project’s data.</label>
      <label>Confirm your Athena password<input ref={password} type="password" autoComplete="current-password"/></label>
    </> : <dl>
      <dt>AI tests and specialist assignments</dt>
      <dd>The selected provider receives the prompt or task description and the specialist’s instructions. API keys use separate provider billing. ChatGPT uses eligible plan usage or credits.</dd>
      <dt>Engineering</dt>
      <dd>Local by default. A new project can use ChatGPT with separate permission for code, diffs, test output and errors. Existing projects keep their original route.</dd>
      <dt>Objectives and Marketing</dt>
      <dd>Viewing objectives and saving campaign drafts use Athena’s own records. They don’t send data to your connected ChatGPT account.</dd>
      <dt>Workflows, automation and conversations</dt>
      <dd>These do not inherit your connected account. Background jobs cannot use your personal connection.</dd>
    </dl>}
    <footer><button type="button" onClick={onClose}>{project?"Cancel":"Done"}</button>
      {onConfirm && <button type="button" className="ath-primary" disabled={!consent} onClick={()=>onConfirm(password.current?.value??"")}>Allow and build <ArrowUpRight size={16}/></button>}
    </footer>
  </dialog>;
}
