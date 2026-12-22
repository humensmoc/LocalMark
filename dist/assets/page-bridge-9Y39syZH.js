import{Z as u}from"./metadata-names-Cf5COVfH.js";import{h as l}from"./video-ai-PMjKpRex.js";function f(e,o,n){if(!e.cues.length)throw Error("当前视频没有可下载的字幕。");return`# ${o.replace(/[\r\n]+/g," ").trim()||"视频字幕"}

- 视频：${n}
- 来源：${e.source}

## 字幕

${e.cues.map(t=>`**${l(t.start)}** ${t.text.trim().replace(/\s*\n\s*/g," ")}`).join(`

`)}
`}function w(e,o,n,r){if(e.key!==o.key||!e.cues.length||!o.cues.length)throw Error("两个字幕来源未完整加载，无法下载。");const t=n.replace(/[\r\n]+/g," ").trim()||"视频字幕",a=(i,d)=>`## ${i}

${d.cues.map(s=>`**${l(s.start)}** ${s.text.trim().replace(/\s*\n\s*/g," ")}`).join(`

`)}`;return`# ${t}

- 视频：${r}

${a("内容转文字",e)}

${a("播放器字幕",o)}
`}function $(e,o,n,r,t){const a=t?w(e,t,n,r):f(e,n,r),i=o.key.replace(/[^a-zA-Z0-9_-]/g,"-"),d=`${u(n,i)}-字幕.md`,s=new Blob([a],{type:"text/markdown;charset=utf-8"}),m=URL.createObjectURL(s),c=document.createElement("a");c.href=m,c.download=d,document.body.append(c);try{c.click()}finally{c.remove(),setTimeout(()=>URL.revokeObjectURL(m),6e4)}}const b="localmark-sidebar-presence";function g(e){var o;if(e.id!==chrome.runtime.id||e.frameId!==0||typeof((o=e.tab)==null?void 0:o.windowId)!="number"||!/^https?:\/\//.test(e.url??""))throw Error("只能从当前网页打开侧边栏。");return chrome.sidePanel.open({windowId:e.tab.windowId})}async function k(e){const o=chrome.sidePanel;typeof o.close=="function"?await o.close({windowId:e}):window.close()}export{b as S,k as c,$ as d,g as o,f as t};
