export type ObservedField={label:string;type:string;autocomplete:string;required:boolean;options:string[]};
export type FactKey="full_name"|"first_name"|"last_name"|"email"|"phone"|"location"|"availability"|"work_authorization"|"resume";
export function classifyField(field:ObservedField):FactKey|null{
  const label=field.label.toLowerCase().trim().replace(/[*:]+$/g,"").trim().replace(/\s+/g," ");
  const type=field.type.toLowerCase();
  // Never infer demographic, legal declarations, EEO, consents, salary, screening questions or credentials.
  if(!label||/password|secret|social security|national id|passport|gender|race|religion|disability|salary|sponsor|citizen|consent|agree|certif|years|experience|visa|criminal|date of birth|\bdob\b/.test(label))return null;
  if(type==="file")return /^(?:upload |attach )?(?:your )?(?:resume|résumé|cv|curriculum vitae)(?: file)?$/.test(label)?"resume":null;
  if(!["text","email","tel","textarea","select-one"].includes(type))return null;
  if(/^(full name|legal name|name|candidate name|applicant name)$/.test(label))return "full_name";
  if(/^(first name|given name)$/.test(label))return "first_name";
  if(/^(last name|family name|surname)$/.test(label))return "last_name";
  if(/^(email|email address|e-mail|e-mail address|contact email)$/.test(label))return "email";
  if(/^(phone|phone number|telephone|mobile|mobile number|contact number)$/.test(label))return "phone";
  if(/^(current location|location|city|current city)$/.test(label))return "location";
  if(/^(availability|notice period|start availability)$/.test(label))return "availability";
  if(/^(work authorization|work authorisation)$/.test(label))return "work_authorization";
  return null;
}
export function publicCareerUrl(value:string){
  const u=new URL(value);
  if(u.protocol!=="https:"||u.username||u.password||u.port||!u.hostname.includes(".")||/^[\d.]+$/.test(u.hostname)||/\.(?:local|internal|localhost|test|invalid|onion|lan)$/i.test(u.hostname)||/(^|\.)(?:linkedin\.com|naukrigulf\.com|indeed\.com|bayt\.com|gulftalent\.com|glassdoor\.com)$/i.test(u.hostname))throw new Error("Choose a public HTTPS employer or ATS career page, not a restricted job portal or internal host.");
  return u;
}
export function freshConfirmation(before:string,after:string){
  const normalized=(s:string)=>s.replace(/\s+/g," ").trim();
  const phrase=/\b(?:your application (?:has been |was )?(?:successfully )?(?:submitted|received)|application (?:submitted successfully|received successfully)|thank you for (?:your application|applying)|we (?:have )?received your application)\b/i;
  const next=normalized(after);return !phrase.test(normalized(before))&&phrase.test(next);
}
