import { MAX_FILE } from './src/rules.js';
import { cpSync, existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { brand } from './client/brand.js';

// Excalidraw fetches its fonts at run time. Serve our own copy, not a CDN's.
const fonts = {
  name: 'excalidraw-fonts',
  transform(code) {
    if (!code.includes('ASSETS_FALLBACK_URL",`https://esm.sh/')) return;
    return { code: code.replace(/("ASSETS_FALLBACK_URL",)`https:\/\/esm\.sh\/.*?\/dist\/prod\/`/, '$1`${location.origin}/`'), map: null };
  },
  closeBundle() { cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'dist/fonts', { recursive: true }); if (!existsSync('dist/_headers')) throw new Error('missing _headers'); },
};

// Lets a frame have its own background and corner radius (see client/frames.js),
// puts Table and Schedule in the More tools menu (see client/tools.jsx), and
// takes larger images. The mouse wheel zooms (see client/wheel.js).
// If an Excalidraw update changes this code, the build stops and says so.
const spots = [
  ['frame outline and clipping', 2, /(\w+)\.roundRect\(0,0,(\w+)\.width,\2\.height,(\w+\.radius\/\w+\.zoom\.value)\)/g, '$1.roundRect(0,0,$2.width,$2.height,window.frameLook.radius($2,$3))'],
  ['frame background', 1, /(\w+)\.filter\((\w+)=>!(\w+)\(\2\)\)\.forEach\((\w+)=>\{try\{let (\w+)=\4\.frameId\|\|(\w+)\.frameToHighlight\?\.id;(?=if\(.{1,80}?return;if\((\w+)\.save\(\))/g, 'window.frameLook.paint($1,$7,$6),$&'],
  ['frame outline in SVG', 1, /(\w+)\.setAttribute\("height",`\$\{(\w+)\.height\}px`\),\1\.setAttribute\("rx",(\w+\.radius)\.toString\(\)\),\1\.setAttribute\("ry",\3\.toString\(\)\)/g, '$1.setAttribute("height",`${$2.height}px`),$1.setAttribute("rx",window.frameLook.radius($2,$3)),$1.setAttribute("ry",window.frameLook.radius($2,$3))'],
  ['frame clipping in SVG', 1, /setAttribute\("height",`\$\{(\w+)\.height\}`\),(\w+)\|\|\((\w+)\.setAttribute\("rx",`\$\{(\w+\.radius)\}`\),\3\.setAttribute\("ry",`\$\{\4\}`\)\)/g, 'setAttribute("height",`${$1.height}`),$2||($3.setAttribute("rx",window.frameLook.radius($1,$4)),$3.setAttribute("ry",window.frameLook.radius($1,$4)))'],
  ['frame background in SVG', 1, /(\w+)=\((\w+),(\w+),(\w+),(\w+),(\w+),(\w+)\)=>\{\5&&\((?=\2\.filter\((\w+)=>!\w+\(\8\)\)\.forEach\((\w+)=>\{if\(!\9\.isDeleted\))/g, '$&window.frameLook.svg($2,$5,$7),'],
  ['More tools menu', 1, /(\w+)\((\w+)\.Item,\{onSelect:\(\)=>\w+\.setActiveTool\(\{type:"frame"\}\)[^}]*"data-testid":"toolbar-frame",[^}]*\}\),/g, '$&...window.moreTools().map(o=>$1($2.Item,o,o["data-testid"])),'],
  ['background of the board', 1, /(?<=isExporting:(\w+)\}=\w+,\[.{1,200}?)(\w+)\.scale\((\w+)\.zoom\.value,\3\.zoom\.value\),(?=\w+&&\w+\(\2,\3\.gridSize,\3\.gridStep,\3\.scrollX,\3\.scrollY,\3\.zoom,(\w+)\/\3\.zoom\.value,(\w+)\/)/g, 'window.boardDots($2,$3,$4,$5,$1),$&'],
  // Excalidraw keeps a second copy of every image it has drawn, as large as it is on the screen: up to 67 MB each.
  // Drawing from the image itself is faster and keeps none. Dark mode and cropping still need the copy.
  ['drawing images', 1, /(case"image":case"text":case"iframe":case"embeddable":\{if\(\w+\.generateElementShape\((\w+),(\w+)\),)\3\.isExporting\)(\{let\[(?:\w+,){3}\w+\]=\w+\(\2,\w+\),\w+=\(\w+\+\w+\)\/2\+(\w+)\.scrollX)/g, '$1$3.isExporting||$2.type==="image"&&$5.theme==="light"&&$5.croppingElementId!==$2.id)$4'],
  ['image quality when zoomed out', 1, /(\w+)\.drawImage\((\w+),(\w+),(\w+),(\w+),(\w+),0,0,(\w+)\.width,\7\.height\)/g, '$1.imageSmoothingQuality="medium",$&'],
  // Excalidraw shrinks photos in a way that freezes the page. See client/images.js.
  ['shrinking images', 1, /(\w+)=await (\w+)\(\1,\{maxWidthOrHeight:\w+\}\)/g, '$1=await window.previewImage($1)??await $2($1,{maxWidthOrHeight:1440})'],
  ['image beside the cursor', 1, /=await (\w+)\((\w+),\{maxWidthOrHeight:96\}\)/g, '=await window.previewImage($2,96)??await $1($2,{maxWidthOrHeight:96})'],
  // "Info" for what is selected. See client/info.jsx.
  ['right-click menu', 1, /viewModeEnabled\?\[(\w+),\.\.\.(\w+)\]:\[(.{1,400}?),(\$?\w+),(\w+)\]\)\}\);(?=\w+\(this,"handleWheel")/g, 'viewModeEnabled?[window.infoItem,$4,$1,...$2]:[window.infoItem,$3,$4,$5])});'],
  ['names in the right-click menu', 1, /(let \w+=(\w+)\.name,\w+=)""(?=;return \2\.label&&\(typeof \2\.label=="function")/g, '$1$2.words??""'],
  ['mouse wheel', 1, /if\((\w+)\.preventDefault\(\),\w+\)return;(?=let\{deltaX:\w+,deltaY:\w+\}=\1;if\(\1\.metaKey\|\|\1\.ctrlKey\).{1,400}?\.\.\.(\w+)\(\{viewportX:.{1,120}?nextZoom:(\w+)\()/g, '$&if(window.wheelZoom($1,this,$2,$3))return;'],
  ['largest image', 1, /=1440,(\w+)=4\*1024\*1024,/g, `=1440,$1=${MAX_FILE},`],
];
const found = spots.map(() => 0);
const additions = {
  name: 'additions',
  transform(code, id) {
    if (!id.includes('@excalidraw/excalidraw/dist')) return;
    spots.forEach(([, , from, to], i) => { found[i] += [...code.matchAll(from)].length; code = code.replace(from, to); });
    return { code, map: null };
  },
  buildEnd() { spots.forEach(([what, n], i) => { if (found[i] !== n) this.error(`Excalidraw's code for the ${what} has changed: found ${found[i]} places, expected ${n}. Update "spots" in vite.config.js.`); }); },
};

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const branding = { name: 'branding', transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/%(name|tagline|panel)%/g, (_, k) => escape(brand[k])) } };

export default defineConfig({
  root: 'client', publicDir: 'public', plugins: [react(), fonts, additions, branding],
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 4000, target: 'es2022' },
});
