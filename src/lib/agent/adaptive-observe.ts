import type { Page,Locator } from "playwright";
import { classifyField,type ObservedField } from "./adaptive-domain.ts";
export async function observeForm(page:Page):Promise<{form:Locator;fields:{node:Locator;meta:ObservedField}[]}|null>{
  // Operate only in the main document and only when exactly one visible form has an applicant name/email or resume field.
  const visible=page.locator("form:visible");const forms=[];
  for(let n=0;n<Math.min(await visible.count(),10);n++){
    const form=visible.nth(n),controls=form.locator("input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]),textarea,select,[contenteditable=true]");
    const fields:{node:Locator;meta:ObservedField}[]=[];
    for(let i=0;i<Math.min(await controls.count(),60);i++){
      const node=controls.nth(i);
      if(!await node.isVisible().catch(()=>false)||!await node.isEnabled().catch(()=>false))continue;
      const meta=await readField(node);
      fields.push({node,meta});
    }
    if(fields.some(f=>["full_name","first_name","last_name","email","resume"].includes(classifyField(f.meta)||"")))forms.push({form,fields});
  }
  return forms.length===1?forms[0]:null;
}
export async function readField(node:Locator):Promise<ObservedField>{
  return node.evaluate(el=>{
        const input=el as HTMLInputElement,labels=Array.from(input.labels||[]).map(x=>x.textContent||"").join(" ").trim();
        const labelled=(el.getAttribute("aria-labelledby")||"").split(/\s+/).map(id=>document.getElementById(id)?.textContent||"").join(" ").trim();
        return {label:labels||labelled||el.getAttribute("aria-label")||el.getAttribute("placeholder")||"",type:el instanceof HTMLSelectElement?"select-one":el instanceof HTMLTextAreaElement?"textarea":el instanceof HTMLInputElement?el.type:"contenteditable",autocomplete:el.getAttribute("autocomplete")||"",required:!!input.required||el.getAttribute("aria-required")==="true",options:el instanceof HTMLSelectElement?Array.from(el.options).map(o=>o.label):[]};
      });
}
