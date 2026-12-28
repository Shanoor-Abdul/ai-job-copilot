import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { observeForm,readField } from "../src/lib/agent/adaptive-observe.ts";
import { classifyField } from "../src/lib/agent/adaptive-domain.ts";
const executable=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||chromium.executablePath();
test("real Chromium recognizes different labels, isolates form, detects screening questions",{skip:!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE&&!existsSync(executable)},async()=>{
  const browser=await chromium.launch({executablePath:executable,headless:true,args:["--no-sandbox"]});
  try{
    const page=await browser.newPage();
    await page.setContent('<form id="search"><input placeholder="Search"></form><form id="candidate"><label for="a">First name *</label><input id="a" required><label>Email address<input type="email" required></label><label>Upload your CV<input type="file"></label><label>Are you legally authorized to work here?<select required><option>Choose</option><option>Yes</option></select></label><button>Submit application</button></form>');
    const result=await observeForm(page);assert.ok(result);
    assert.deepEqual(result.fields.map(f=>classifyField(f.meta)),["first_name","email","resume",null]);
    await result.fields[0].node.fill("Test");assert.equal(await result.fields[0].node.inputValue(),"Test");
    assert.equal((await readField(result.fields[0].node)).label,"First name *");
    await page.locator("#candidate").evaluate(el=>{el.insertAdjacentHTML("beforeend",'<label>Expected salary<input required></label>');});
    const updated=await observeForm(page);assert.equal(updated.fields.length,5);assert.equal(classifyField(updated.fields[4].meta),null);
  }finally{await browser.close();}
});
