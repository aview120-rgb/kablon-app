// node make.cjs <0-4> <outdir>: renders one promo video. Music and sounds are synthesised here, nothing is licensed.
const {chromium}=require('playwright'),{spawn}=require('child_process'),fs=require('fs');
(async()=>{const v=+process.argv[2],out=process.argv[3],fps=30,b=await chromium.launch(),p=await b.newPage({viewport:{width:1080,height:1920}});
await p.goto('file://'+__dirname+'/'+(process.env.SCENE||'scene')+'.html');const pub=__dirname+'/../public';await p.addStyleTag({content:fs.readFileSync(pub+'/fonts/fonts.css','utf8').replace(/url\((.*?)\)/g,(_,u)=>`url(data:font/woff2;base64,${fs.readFileSync(pub+u,'base64')})`)});
await p.evaluate(()=>Promise.all(['400 50px "Secular One"','600 50px Rubik','400 50px Rubik'].flatMap(f=>[document.fonts.load(f,'א'),document.fonts.load(f,'a')])));
const q=await p.evaluate(v=>V[v].q,v),tail=process.env.SCENE?2.4:2.8,D=await p.evaluate(v=>V[v].D,v)||q+tail+(process.env.SCENE==='scene3'?3.4:4.2),sr=44100,N=Math.floor(D*sr),a=new Float32Array(N);
const note=(t,f,d,g,k=5)=>{const s=Math.floor(t*sr);for(let i=0;i<d*sr&&s+i<N;i++){const x=i/sr;a[s+i]+=g*Math.exp(-k*x)*Math.min(1,x*300)*(Math.sin(6.2832*f*x)+.35*Math.sin(12.566*f*x)+.12*Math.sin(18.85*f*x))}};
const s5=process.env.SCENE==='scene5',tr=s5?[1,1.19,.89,1.12,1.33][v]:1,bt=s5?[.25,.21,.23,.3,.17][v]:.25,bass=[110,0,130.8,0,146.8,0,130.8,123.5],mel=[440,523.3,0,493.9,440,0,415.3,440,0,523.3,587.3,0,523.3,493.9,415.3,0];
for(let i=0;i*bt<D-.4;i++){const t=i*bt;if(t>=q-.05&&t<q+.9)continue;if(bass[i%8])note(t,bass[i%8]*tr,.5,.2,6);if(i>4&&mel[i%16])note(t,mel[i%16]*tr,.35,.07,9)}
for(let k=5;k>0;k--)note(q-k,1100,.12,.16,40);(process.env.SCENE?[196,233.1,293.7,392]:[523.3,659.3,784,1046.5]).forEach((f,i)=>note(q+i*.09,f,.9,.16,4));
const w=Buffer.alloc(44+N*2);w.write('RIFF',0);w.writeUInt32LE(36+N*2,4);w.write('WAVEfmt ',8);w.writeUInt32LE(16,16);w.writeUInt16LE(1,20);w.writeUInt16LE(1,22);w.writeUInt32LE(sr,24);w.writeUInt32LE(sr*2,28);w.writeUInt16LE(2,32);w.writeUInt16LE(16,34);w.write('data',36);w.writeUInt32LE(N*2,40);
for(let i=0;i<N;i++)w.writeInt16LE(Math.round(Math.tanh(a[i]*1.6)*30000*Math.min(1,(N-i)/sr/.5)),44+i*2);fs.writeFileSync(`${out}/${v}.wav`,w);
const f=spawn('ffmpeg',['-y','-loglevel','error','-f','image2pipe','-framerate',fps,'-c:v','mjpeg','-i','-','-i',`${out}/${v}.wav`,'-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-shortest','-movflags','+faststart',`${out}/${{scene2:'tik',scene3:'hook',scene4:'stay',scene5:'fresh'}[process.env.SCENE]||'balashim'}-${v+1}.mp4`],{stdio:['pipe',1,2]});
const step=process.env.STILLS;if(step){for(const [n,t] of [['a',0],['b',q-2.5],['c',q+1],['d',D-1]]){await p.evaluate(([v,t])=>render(v,t),[v,t]);await p.screenshot({path:`${out}/s${v}${n}.png`})}f.kill();await b.close();process.exit()}
let prev,last='';for(let i=0;i<D*fps;i++){const h=await p.evaluate(([v,t])=>(render(v,t),document.getElementById('s').innerHTML),[v,i/fps]);if(h!==last){prev=await p.screenshot({type:'jpeg',quality:93});last=h}if(!f.stdin.write(prev))await new Promise(r=>f.stdin.once('drain',r))}
f.stdin.end();await new Promise(r=>f.on('close',r));await b.close()})()
