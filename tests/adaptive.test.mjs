import test from "node:test";
import assert from "node:assert/strict";
import { classifyField,publicCareerUrl,freshConfirmation } from "../src/lib/agent/adaptive-domain.ts";
import { linkedInCommentPayload } from "../src/lib/agent/linkedin-domain.ts";
import { alertPortal,parseAlertLinks } from "../src/lib/agent/alert-domain.ts";
const field=(label,type="text")=>({label,type,autocomplete:"",required:true,options:[]});
test("recognizes exact applicant fields without inventing legal and screening answers",()=>{
  assert.equal(classifyField(field("First name *")),"first_name");
  assert.equal(classifyField(field("Upload your CV","file")),"resume");
  assert.equal(classifyField(field("Expected salary")) ,null);
  assert.equal(classifyField(field("Do you need sponsorship?","select-one")),null);
  assert.equal(classifyField(field("I agree to privacy policy","checkbox")),null);
  assert.equal(classifyField(field("Upload passport","file")),null);
});
test("adaptive destination rejects restricted portals and non-public URLs",()=>{
  assert.equal(publicCareerUrl("https://careers.example.com/apply/123").hostname,"careers.example.com");
  for(const url of ["https://www.linkedin.com/jobs/view/123","https://www.naukrigulf.com/jobs","http://example.com","https://127.0.0.1","https://example.internal","https://user:pw@example.com"])assert.throws(()=>publicCareerUrl(url));
});
test("only freshly observed confirmation phrase counts",()=>{
  assert.equal(freshConfirmation("Apply now","Thank you for applying!"),true);
  assert.equal(freshConfirmation("Thank you for applying!","Thank you for applying!"),false);
  assert.equal(freshConfirmation("Review form","Your information was saved"),false);
});
test("LinkedIn comment creates a real person annotation on the exact approved post",()=>{
  const payload=linkedInCommentPayload("urn:li:person:actor","urn:li:share:123","urn:li:person:author","Recruiter Name","Interested. CV shared.");
  assert.deepEqual(payload.message.attributes,[{start:0,length:14,value:{person:{person:"urn:li:person:author"}}}]);
  assert.throws(()=>linkedInCommentPayload("urn:li:person:actor","urn:li:activity:123","urn:li:person:author","Name","Comment"));
});
test("job alerts only parse direct matching portal links, not trackers or unrelated links",()=>{
  assert.equal(alertPortal("Alert <jobs@linkedin.com>"),"LinkedIn");
  assert.equal(alertPortal("fake@linkedin.com.evil.test"),null);
  const html='<a href="https://www.linkedin.com/jobs/view/1234?trk=email">Senior React Engineer</a><a href="https://tracker.invalid/?url=linkedin.com">Senior Engineer</a><a href="https://www.linkedin.com/jobs/view/1234">Duplicate title</a>';
  assert.deepEqual(parseAlertLinks(html,"LinkedIn"),[{url:"https://www.linkedin.com/jobs/view/1234",title:"Senior React Engineer"}]);
  assert.equal(parseAlertLinks('<a href="https://www.naukrigulf.com/react-developer-jobs-in-dubai-123">React Developer</a>',"NaukriGulf").length,1);
});
