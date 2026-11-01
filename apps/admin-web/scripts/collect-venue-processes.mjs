// Read-only OS RSS companion; it never attaches to or controls a browser page.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
const [pidText,path]=process.argv.slice(2),root=Number(pidText);
if(!Number.isInteger(root)||root<1||!path)throw Error('Usage: node scripts/collect-venue-processes.mjs <owned headless browser PID> <output.json>');
const report={rootPID:root,definition:'macOS ps per-process RSS KiB; shared pages may be counted more than once. GPU process RSS is not GPU/VRAM allocation. Collection starts when this companion is launched, not necessarily at benchmark start.',samples:[]};
function sample(){
  const processes=execFileSync('ps',['-axo','pid=,ppid=,rss=,command='],{encoding:'utf8'}).trim().split('\n').map(line=>{
    const m=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);return m?{pid:+m[1],ppid:+m[2],rssKiB:+m[3],command:m[4]}:null;
  }).filter(Boolean);
  const browser=processes.find(p=>p.pid===root);if(!browser)return false;
  if(!browser.command.includes('chrome-headless-shell')) throw Error('PID is not the expected owned headless browser');
  const ids=new Set([root]);let size=0;while(size!==ids.size){size=ids.size;for(const p of processes)if(ids.has(p.ppid))ids.add(p.pid);}
  const items=processes.filter(p=>ids.has(p.pid)).map(p=>({pid:p.pid,ppid:p.ppid,rssKiB:p.rssKiB,
    role:p.pid===root?'browser':p.command.includes('--type=gpu-process')?'gpu-process':p.command.includes('--type=renderer')?'renderer':p.command.includes('--type=utility')?'utility':'helper'}));
  report.samples.push({atUTC:new Date().toISOString(),processes:items});writeFileSync(path,JSON.stringify(report,null,2)+'\n');return true;
}
while(sample())await new Promise(resolve=>setTimeout(resolve,50000));
