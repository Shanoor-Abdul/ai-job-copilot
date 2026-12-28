type Env=Record<string,string|undefined>;
export function gmailSetupIssues(env:Env){
  const missing:string[]=[];
  for(const name of ["GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","APP_ORIGIN"]){
    if(!env[name]?.trim())missing.push(name);
  }
  if(env.APP_ORIGIN){
    try{const url=new URL(env.APP_ORIGIN);if(url.username||url.password||url.pathname!=="/"||url.search||url.hash||!(url.protocol==="https:"||(url.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(url.hostname))))throw new Error();}catch{missing.push("APP_ORIGIN (use a valid HTTPS origin or localhost)");}
  }
  if(Buffer.from(env.AGENT_ENCRYPTION_KEY||"","base64").length!==32)missing.push("AGENT_ENCRYPTION_KEY (base64, 32 bytes)");
  return missing;
}
export function browserSetupIssues(env:Env){
  return ["BROWSERBASE_API_KEY","BROWSERBASE_PROJECT_ID"].filter(name=>!env[name]?.trim());
}
