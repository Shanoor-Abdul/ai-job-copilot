import { load } from "cheerio";
export type AlertPortal="LinkedIn"|"NaukriGulf";
export function alertPortal(from:string):AlertPortal|null{
  const email=(from.match(/<([^<>]+)>\s*$/)?.[1]||from).trim().toLowerCase();
  const domain=email.split("@")[1]||"";
  if(domain==="linkedin.com"||domain.endsWith(".linkedin.com"))return "LinkedIn";
  if(domain==="naukrigulf.com"||domain.endsWith(".naukrigulf.com"))return "NaukriGulf";
  return null;
}
export function parseAlertLinks(html:string,portal:AlertPortal){
  const $=load(html.slice(0,300000));const results:{url:string;title:string}[]=[];const seen=new Set<string>();
  $("a[href]").each((_,el)=>{
    try{
      const url=new URL($(el).attr("href")||"");
      if(url.protocol!=="https:"||url.username||url.password)return;
      const host=url.hostname,linked=host==="linkedin.com"||host.endsWith(".linkedin.com"),naukri=host==="naukrigulf.com"||host.endsWith(".naukrigulf.com");
      if(portal==="LinkedIn"&&(!linked||!/^\/jobs\/view\/(?:[^/]*-)?\d+\/?$/.test(url.pathname)))return;
      if(portal==="NaukriGulf"&&(!naukri||!/(?:\/job-listings-|[-/]jobs-in-)/i.test(url.pathname)))return;
      const title=$(el).text().replace(/\s+/g," ").trim().slice(0,200);
      if(title.length<5||/^(view job|apply now|learn more|see job|view all|apply|view details|click here|read more)$/i.test(title))return;
      const canonical=url.origin+url.pathname;if(seen.has(canonical))return;seen.add(canonical);
      results.push({url:canonical,title});
    }catch{/* ignore non-direct / malformed links */}
  });
  return results.slice(0,50);
}
