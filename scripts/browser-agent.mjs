// Local or remote CDP browser worker for explicitly authorized sites.
// No stealth, CAPTCHA solving, password collection, or automatic form submission.
import { chromium } from "playwright";
import { readFile,writeFile,mkdir,chmod } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin,stdout } from "node:process";

const [command,configPath]=process.argv.slice(2);
if(!["login","collect","prepare"].includes(command)||!configPath)throw new Error("Usage: npm run browser:agent -- login|collect|prepare path/to/config.json");
const config=JSON.parse(await readFile(configPath,"utf8"));
if(config.authorized!==true||!config.permissionNote?.trim())throw new Error("Explicit authorization for site automation is required.");
if(!config.allowedOrigins?.length||!config.profileDir)throw new Error("Configure allowedOrigins and unique private profileDir.");
const profile=path.resolve(config.profileDir);
await mkdir(profile,{recursive:true,mode:0o700});await chmod(profile,0o700);
const approved=new Set(config.allowedOrigins.map(x=>new URL(x).origin));
const assertUrl=url=>{const parsed=new URL(url);if(!approved.has(parsed.origin)||(!["https:","http:"].includes(parsed.protocol)))throw new Error("Navigation outside authorized origins");return parsed.href;};
const rl=createInterface({input:stdin,output:stdout});
let browser,context;
try{
  // Optional per-user cloud Chromium CDP session. Never expose its URL to the frontend or logs.
  if(process.env.AGENT_BROWSER_CDP_URL){
    browser=await chromium.connectOverCDP(process.env.AGENT_BROWSER_CDP_URL);
    context=browser.contexts()[0];if(!context)throw new Error("Remote session has no context");
  }else{
    context=await chromium.launchPersistentContext(profile,{headless:command==="collect"&&config.headless===true});
  }
  context.setDefaultTimeout(12000);
  const page=await context.newPage();
  const navigate=async url=>{await page.goto(assertUrl(url),{waitUntil:"domcontentloaded"});assertUrl(page.url());};
  async function checkGate(){
    if(config.loginRequiredSelector&&await page.locator(config.loginRequiredSelector).first().isVisible().catch(()=>false))throw new Error("Login required. Run login manually.");
    if(config.challengeSelector&&await page.locator(config.challengeSelector).first().isVisible().catch(()=>false))throw new Error("Verification challenge. Pause and complete it manually.");
  }
  if(command==="login"){
    await navigate(config.loginUrl||config.listUrl);
    await rl.question("Complete login in browser (or authorized provider live view), then press Enter. Do not type credentials here. ");
  }else if(command==="collect"){
    await navigate(config.listUrl);await checkGate();
    const jobs=[],seen=new Set();const selectors=config.selectors||{};
    for(let n=0;n<Math.min(config.maxPages||1,10);n++){
      const cards=page.locator(selectors.card);await cards.first().waitFor({state:"visible"}).catch(()=>{});
      const count=Math.min(await cards.count(),100);
      for(let i=0;i<count;i++){
        const card=cards.nth(i),get=async key=>selectors[key]?((await card.locator(selectors[key]).first().textContent().catch(()=>null))||"").trim():"";
        const raw=await card.locator(selectors.link).first().getAttribute("href").catch(()=>null);if(!raw)continue;
        const url=new URL(raw,page.url());if(!approved.has(url.origin)||seen.has(url.href))continue;
        const title=await get("title"),company=await get("company");if(!title||!company)continue;
        const publishedRaw=selectors.published?await card.locator(selectors.published).first().getAttribute("datetime").catch(()=>null):null;
        const published=publishedRaw&&Number.isFinite(Date.parse(publishedRaw))?new Date(publishedRaw).toISOString():null;
        seen.add(url.href);jobs.push({portal:config.portal||"Other",source_url:url.href,title,company,location:await get("location"),description:await get("description"),published_at:published,recruiter_email:null,email_verified:false});
      }
      if(!selectors.next)break;const next=page.locator(selectors.next).first();if(!await next.isVisible()||!await next.isEnabled())break;
      await next.click();await page.waitForLoadState("domcontentloaded");assertUrl(page.url());await checkGate();await page.waitForTimeout(1200);
    }
    const output=path.resolve(config.output||"browser-jobs.json");
    await writeFile(output,JSON.stringify(jobs,null,2),{mode:0o600});
    console.log("Exported "+jobs.length+" listings to "+output+"; import into Agent workspace.");
    // Optionally import through the logged-in application session. Requires manual app sign-in in same isolated context.
    if(config.appOrigin){
      const origin=new URL(config.appOrigin).origin;
      if(!approved.has(origin))throw new Error("App origin is not authorized");
      const response=await context.request.post(origin+"/api/agent",{headers:{origin},data:{action:"import",jobs:jobs.slice(0,100)}});
      if(!response.ok())throw new Error("Import failed; sign in to the app using the browser profile, or upload exported JSON manually.");
      console.log("Imported first "+Math.min(jobs.length,100)+" listings into the connected app.");
    }
  }else{
    await navigate(config.applicationUrl);await checkGate();
    if(!Array.isArray(config.fields))throw new Error("Configure form fields");
    for(const field of config.fields){
      if(typeof field.selector!=="string"||typeof field.value!=="string")throw new Error("Explicit confirmed field values required");
      const input=page.locator(field.selector).first();
      if(field.kind==="file")await input.setInputFiles(path.resolve(field.value));
      else if(field.kind==="select")await input.selectOption(field.value);
      else if(field.kind==="text")await input.fill(field.value);
      else throw new Error("Unsupported input type");
    }
    console.log("Form prepared. Review all answers in the browser. No automated submit.");
    await rl.question("Submit manually if correct, then press Enter to close. ");
  }
}finally{rl.close();if(browser)await browser.close();else if(context)await context.close();}
