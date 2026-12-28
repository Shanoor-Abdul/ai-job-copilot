import test from "node:test";
import assert from "node:assert/strict";
import { canonicalUrl,isRecent,matchJob,defaultSettings,importSchema,deliveryKey,applicationText,commentText } from "../src/lib/agent/domain.ts";
const now=Date.parse("2026-12-28T20:00:00Z");
const recent=new Date(now-3600000).toISOString();
test("LinkedIn job IDs normalize from tracking and slug URLs",()=>{
  assert.equal(canonicalUrl("https://www.linkedin.com/jobs/view/senior-engineer-12345/?trk=feed"),"https://www.linkedin.com/jobs/view/12345");
  assert.equal(canonicalUrl("https://www.linkedin.com/jobs/view/12345?refId=abc"),"https://www.linkedin.com/jobs/view/12345");
});
test("generic links remove tracking, preserve job identifiers",()=>{
  assert.equal(canonicalUrl("https://example.com/job?utm_source=mail&id=32#top"),"https://example.com/job?id=32");
});
test("48-hour date guard excludes unknown, old and future dates",()=>{
  assert.equal(isRecent(recent,48,now),true);
  assert.equal(isRecent(null,48,now),false);
  assert.equal(isRecent("bad",48,now),false);
  assert.equal(isRecent("2026-12-26T19:59:59Z",48,now),false);
  assert.equal(isRecent("2026-12-29T00:00:00Z",48,now),false);
});
test("match needs saved title, location, skills and recent date",()=>{
  const settings={...defaultSettings,titles:["Frontend Developer"],locations:["UAE","Qatar"]};
  const job={title:"Senior Frontend Developer",location:"Dubai",description:"React TypeScript Next.js Node.js HTML",published_at:recent};
  assert.equal(matchJob(job,settings,["React","TypeScript"],now).eligible,true);
  assert.equal(matchJob({...job,published_at:null},settings,["React","TypeScript"],now).eligible,false);
  assert.equal(matchJob({...job,location:"Berlin"},settings,["React","TypeScript"],now).eligible,false);
  assert.equal(matchJob(job,settings,[],now).eligible,false);
});
test("verification requires a public email present in source description",()=>{
  const base={portal:"LinkedIn",source_url:"https://example.com/job",title:"React Developer",company:"Example",published_at:recent,recruiter_email:"jobs@example.com",email_verified:true};
  assert.equal(importSchema.safeParse({...base,description:"No recruiter email"}).success,false);
  assert.equal(importSchema.safeParse({...base,description:"Send CV to jobs@example.com"}).success,true);
  assert.equal(importSchema.safeParse({...base,source_url:"javascript:alert(1)",description:"Send CV to jobs@example.com"}).success,false);
});
test("duplicate delivery key blocks same employer and role across recipients",()=>{
  assert.equal(deliveryKey("one@example.com","Sample Co","Senior Front-End"),deliveryKey("two@example.com","sample co","senior front end"));
});
test("draft only uses provided facts; comment has no private details",()=>{
  assert.match(applicationText({title:"React Developer",company:"Example"},"Confirmed React experience","Abdul"),/Confirmed React experience/);
  assert.equal(commentText("React Developer"),"Interested in the React Developer role. I have shared my updated CV and details via email. Kindly review and let me know if you need any further information. Thank you!");
});
