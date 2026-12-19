import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium} = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const source='fn main(){ let mut nums=vec![2,3]; nums.push(7); println!("{:?}", nums); }';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const dir=mkdtempSync(path.join(os.tmpdir(),'agora-rust-editor-'));
try {
  const page=await browser.newPage({ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
  page.on('pageerror',err=>console.log(err.message));
  page.setDefaultTimeout(10000);
  await page.exposeFunction('runRust',request=>{
    if (request.action==='build') {
      assert.deepEqual(request,{action:'build',objectId:'rusttest',language:'rust',code:source});
      return {exitCode:0,output:'built'};
    }
    assert.deepEqual(request,{objectId:'rusttest',language:'rust',code:source});
    // Only compile this fixed fixture, never code provided by the browser.
    execFileSync('rustc',['-','--edition=2021','-o',dir+'/app'],{input:source});
    return {output:execFileSync(dir+'/app',{encoding:'utf8'}),exitCode:0};
  });
  await page.addInitScript(src=>{window.source=src},source);
  await page.goto((process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191')+'/tests/integration/rust-ide.html');
  await page.locator('.cide-textarea').press('Shift+Enter');
  await page.locator('.cide-output').waitFor();
  assert.equal((await page.locator('.cide-output').textContent()).trim(),'[2, 3, 7]');
  await page.locator('.cide-execution .cide-btn').nth(1).click();
  await page.locator('.cide-output').filter({hasText:'built'}).waitFor();
  await page.locator('.cide-execution .cide-btn').nth(2).click();
  assert.deepEqual(await page.evaluate(()=>window.opened),['/main.rs',{vizOpen:true,vizLanguage:'rust',vizStep:0,vizCode:source}]);
  console.log('PASS live editor source -> rustc -> output, IDE visualizer handoff');
} finally {
  await browser.close();
  rmSync(dir,{recursive:true,force:true});
}
