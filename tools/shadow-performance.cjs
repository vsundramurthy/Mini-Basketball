const {chromium} = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
// Run with Playwright and Chrome. Optional arguments: preview URL and expected SHA.
const site = new URL(process.argv[2] || 'https://game-arena-venkat.vercel.app/');
assert(site.protocol === 'https:' && site.hostname.endsWith('.vercel.app'), 'Expected a Vercel deployment');
const url = site.origin + '/';
const expected = process.argv[3];
const games = {basketball:'basketball', bullseye:'bullseye', galaxy:'galaxy-blitz',
  turbo:'turbo-rush', bowling:'strike-zone', cricket:'cricket-smash',
  penalty:'penalty-kings', hyperpuck:'hyper-puck'};
const dir = fs.mkdtempSync(process.cwd() + '/shadow-results-');
console.log('Results:',dir);
async function main(){
  const browser = await chromium.launch({channel:'chrome',headless:false});
  const rows = [];
  let build;
  try {
    for(const [game,slug] of Object.entries(games)){
      const context = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1});
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const row = {game};
      rows.push(row);
      try {
        const response = await context.request.get(url+'api/version');
        assert(response.ok(),'Version check failed');
        const version = await response.json();
        assert(version.id && version.revision);
        if(expected) assert.equal(version.revision,expected,'Unexpected deployment revision');
        if(!build){build=version; console.log(build)}
        assert.equal(version.id,build.id,'Shadow changed during test');
        await page.addInitScript(origin=>{
          if(location.origin===origin){
            localStorage.setItem('mini-basketball-name','ArenaTester');
            localStorage.setItem('arena-continue-as-guest','1');
          }
        }, site.origin);
        await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
        assert.equal(await page.locator('meta[name="arena-build"]').getAttribute('content'),encodeURIComponent(build.id));
        const tile=page.locator('#arena-tile-'+slug);
        await tile.waitFor();
        await page.locator('[aria-label="Decline cookies"]').click();
        await page.locator('#arena-cookie').waitFor({state:'hidden'});
        for(const visit of ['first','repeat']){
          console.log(game,visit);
          const mark='arena:'+game+':playable';
          const count=await page.evaluate(m=>performance.getEntriesByName(m).length,mark);
          await tile.click();
          if(game==='cricket') await page.getByText(/^start match$/i).click();
          await page.waitForFunction(([m,n])=>performance.getEntriesByName(m).length>n,[mark,count],{timeout:90000});
          await page.waitForTimeout(11000);
          await page.locator('#arena-nav [aria-label="Game Arena"]').click();
          await tile.waitFor();
          await page.locator('#arena-screen #settings-button').click();
          const panel=page.locator('#arena-performance');
          await panel.locator('button').first().click();
          const pending=page.waitForEvent('download');
          await panel.getByText('Export JSON',{exact:true}).click();
          const file=dir+'/'+game+'-'+visit+'.json';
          await (await pending).saveAs(file);
          const runs=JSON.parse(fs.readFileSync(file,'utf8')).visits.filter(r=>r.game===game);
          assert.equal(runs.length,visit==='first'?1:2,'Unexpected visit count');
          const r=runs.at(-1);
          assert(Number.isFinite(r.play) && r.frames>0 && r.elapsed>=9500,'Missing timing or incomplete FPS sample');
          assert.equal(r.quality,'high','Benchmark requires unchanged high graphics quality');
          row[visit+'Ms']=Math.round(r.play);
          row[visit+'FPS']=+(1000*r.frames/r.elapsed).toFixed(1);
          row[visit+'Quality']=r.quality;
          row[visit+'SlowFrames']=r.slow;
          row[visit+'Bytes']=r.bytes;
          await page.locator('#settings-close').click();
        }
      } catch(e){
        process.exitCode=1;
        row.error=e.message.split('\n')[0];
        console.error(game,e.message);
        await page.screenshot({path:dir+'/'+game+'.png',timeout:3000}).catch(()=>{});
      } finally {
        fs.writeFileSync(dir+'/summary.json',JSON.stringify({url,build,browser:browser.version(),rows},null,2));
        await context.close();
      }
    }
  } finally {console.table(rows);await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
