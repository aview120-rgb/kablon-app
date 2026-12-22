// Static files, bundled into the Worker.
import f0 from '../public/index.html';
import f1 from '../public/legal.html';
import f2 from '../public/fonts/LICENSE-rubik.txt';
import f3 from '../public/fonts/LICENSE-secular-one.txt';
import f4 from '../public/fonts/fonts.css';
import f5 from '../public/fonts/rubik-hebrew-400-normal.woff2';
import f6 from '../public/fonts/rubik-hebrew-600-normal.woff2';
import f7 from '../public/fonts/rubik-latin-400-normal.woff2';
import f8 from '../public/fonts/rubik-latin-600-normal.woff2';
import f9 from '../public/fonts/secular-one-hebrew-400-normal.woff2';
import f10 from '../public/fonts/secular-one-latin-400-normal.woff2';
const files={
 '/':[f0,'text/html;charset=utf-8'],
 '/legal.html':[f1,'text/html;charset=utf-8'],
 '/fonts/LICENSE-rubik.txt':[f2,'text/plain;charset=utf-8'],
 '/fonts/LICENSE-secular-one.txt':[f3,'text/plain;charset=utf-8'],
 '/fonts/fonts.css':[f4,'text/css;charset=utf-8'],
 '/fonts/rubik-hebrew-400-normal.woff2':[f5,'font/woff2'],
 '/fonts/rubik-hebrew-600-normal.woff2':[f6,'font/woff2'],
 '/fonts/rubik-latin-400-normal.woff2':[f7,'font/woff2'],
 '/fonts/rubik-latin-600-normal.woff2':[f8,'font/woff2'],
 '/fonts/secular-one-hebrew-400-normal.woff2':[f9,'font/woff2'],
 '/fonts/secular-one-latin-400-normal.woff2':[f10,'font/woff2'],
};
export function page(path){
 const f=files[path];if(!f)return null;
 return new Response(f[0],{headers:{'content-type':f[1],'cache-control':path.startsWith('/fonts/')?'public,max-age=604800':'public,max-age=60','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer'}});
}
