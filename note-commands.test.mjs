import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const bundle = buildSync({
	stdin: {
		contents: "export * from './src/intake/service'; export * from './src/telegram/api'; export * from './src/commands/parse'; export * from './src/commands/hints'; export * from './src/settings'; export * from './src/ui/note-modal';",
		resolveDir: process.cwd(),
	},
	bundle: true, write: false, external: ['obsidian'], format: 'cjs', platform: 'node',
});
const sends = [];
let richFailure, failAt=1;
const notices = [];
const api = {
	normalizePath:s=>s,
	Modal: class {},
	AbstractInputSuggest: class {},
	Notice: class {constructor(text){notices.push(text);}},
	getFrontMatterInfo: text => ({ contentStart: /^---\n[\s\S]*?\n---\n/.exec(text)?.[0].length ?? 0 }),
	requestUrl: async ({url, body}) => {
		const rich = url.endsWith('/sendRichMessage');
		assert.ok(rich || url.endsWith('/sendMessage'));
		const params = JSON.parse(body);
		assert.equal(Boolean(params.rich_message),rich);
		sends.push(params);
		if (rich && richFailure && sends.length===failAt) {
			if (richFailure instanceof Error) throw richFailure;
			return richFailure;
		}
		return { status: 200, text: '{"ok":true,"result":true}' };
	},
};
const mod = {};
new Function('require', 'module', bundle.outputFiles[0].text)(id => {
	assert.equal(id, 'obsidian');
	return api;
}, mod);
const { IntakeService, mergeSettings, parseCommand, availableName, buildCommandHints } = mod.exports;
const file = {path:'Home/Lists.md', name:'Lists.md', extension:'md'};
const note = {id:'id', name:'shoppinglist', path:file.path, headings:['Home','Shopping'], menu:true};
assert.deepEqual(mergeSettings({}).commands.notes, []);
const settings = mergeSettings({commands:{notes:[note]}});
settings.telegram.allowedChats = [{id:1,type:'supergroup'}];
settings.telegram.botUsername = 'mybot';
let source = '---\nprivate: YAML\n---\n# Home\n## Shopping\n- [ ] A & <B>\n### Sub\n- [x] C\n## Other\nPRIVATE';
let reads = 0;
const heading = (heading,level,line) => ({heading,level,position:{start:{line}}});
let headings = [heading('Home',1,3),heading('Shopping',2,4),heading('Sub',3,6),heading('Other',2,8)];
const app = {
	vault: {
		getFileByPath: path => path === file.path ? file : null,
		read: async () => { reads++; return source; },
		getName: () => 'Test',
	},
	metadataCache: {getFileCache: () => ({headings})},
};
const storage = new Map();
app.loadLocalStorage = key => structuredClone(storage.get(key));
app.saveLocalStorage = (key,value) => storage.set(key,structuredClone(value));
let serial = 0;
const intake = new IntakeService({app, settings});
async function send(text='/shoppinglist',id=1) {
	sends.length = 0;
	await intake.consume([{update_id:++serial,message:{chat:{type:'supergroup',id,title:'Mock'},text,is_topic_message:true,message_thread_id:5}}]);
	return sends.map(m => m.text ?? m.rich_message.html).join('\n');
}
assert.equal(await send('/shoppinglist',2),'');
assert.equal(reads,0);
assert.equal(await send('/ShoppingList@mybot'),'<p><b>Shopping</b></p><ul><li><input type="checkbox">A &amp; &lt;B&gt;</li></ul><p><b>Sub</b></p><ul><li><input type="checkbox" checked>C</li></ul>');
assert.equal(sends[0].message_thread_id,5);
assert.equal(sends[0].rich_message.skip_entity_detection,true);
assert.equal(sends.length,1);
richFailure = {status:404,text:'{"ok":false,"description":"Not Found"}'};
await send();
assert.equal(sends.length,2);
assert.equal(sends[1].text,'<b>Shopping</b>\n☐ A &amp; &lt;B&gt;\n<b>Sub</b>\n☑ C');
assert.equal(sends[1].message_thread_id,5);
assert.equal(sends[1].parse_mode,'HTML');
assert.equal(sends[1].link_preview_options.is_disabled,true);
const originalError = console.error;
try {
	console.error = () => {};
	for (richFailure of [new Error('timeout'),{status:404,text:'gateway error'},
		{status:500,text:'{"ok":false,"description":"Not Found"}'},
		{status:400,text:'{"ok":false,"description":"chat not found"}'}]) {
		await send();
		assert.equal(sends.length,1);
	}
} finally {
	console.error = originalError;
	richFailure = undefined;
}
assert.match(await send('/shoppinglist extra'),/without arguments/);
assert.match(await send('/topics'),/topics/i);
const target = settings.commands.notes[0];
target.path = 'missing.md';
assert.match(await send(),/missing/);
target.path = file.path;
source += '\n## Shopping\nprivate';
assert.match(await send(),/missing/);
headings.push(heading('Shopping',2,10));
assert.match(await send(),/ambiguous/);
source = '# Home\n## Shopping\n## Other\nPRIVATE';
headings = [heading('Home',1,0),heading('Shopping',2,1),heading('Other',2,2)];
assert.match(await send(),/empty/);
source = '# Home\n## Shopping\n~~~\n## fake\n~~~\n## Other\nPRIVATE';
headings[2] = heading('Other',2,5);
assert.match(await send(),/fake/);
assert.doesNotMatch(sends[0].text,/PRIVATE/);
target.headings = [];
headings = [];
source = '---\nprivate: YAML\n---\n' + '😀&<>'.repeat(2100);
assert.equal((await send()).replaceAll('\n',''),'😀&amp;&lt;&gt;'.repeat(2100));
assert.ok(sends.length > 1 && sends.every(m => m.text.length <= 4096 && m.text.isWellFormed() && !/&[^;]*$/.test(m.text)));
assert.ok(sends.every(m => m.parse_mode === 'HTML'));
source = '- [ ] Parent\n  - [X] Child\n    * [ ] <img src="https://example.org">\n- [x] Done\n~~~\n- [ ] Code\n~~~\n<a href="tg://photo">x</a>';
const nested = await send();
assert.match(nested, /Parent<ul><li><input type="checkbox" checked>Child<ul><li><input type="checkbox">&lt;img/);
assert.ok(nested.includes('</li></ul></li></ul></li><li><input type="checkbox" checked>Done</li></ul>'));
assert.ok(nested.includes('- [ ] Code'));
assert.doesNotMatch(nested, /<img|<a /);
assert.deepEqual(Object.keys(sends[0].rich_message).sort(),['html','skip_entity_detection']);
source = '- [x] ' + '😀&<>'.repeat(2100);
await send();
validatePages();
assert.equal(sends.map(m=>m.rich_message.html.replace(/<[^>]+>/g,'')).join(''),'😀&amp;&lt;&gt;'.repeat(2100));
richFailure = {status:400,text:'{"ok":false,"description":"Bad Request: message is too long"}'};
await send();
assert.ok(sends.length > 2 && sends.slice(1).every(m => m.text.length <= 4096 && m.text.isWellFormed()));
assert.equal(sends.slice(1).map(m => m.text).join('').replaceAll('\n',''),'☑ '+'😀&amp;&lt;&gt;'.repeat(2100));
richFailure = undefined;
source = 'plain note';
settings.commands.noteLinks = {enabled:true,template:'https://example.org/{notePath}?x=1&y=2'};
assert.match(await send(),/Home%2FLists.md\?x=1&amp;y=2/);
assert.ok(buildCommandHints([], [note]).some(h=>h.command === note.name));
assert.ok(!buildCommandHints([], [{...note, menu:false}]).some(h=>h.command === note.name));
for(const n of ['tasks','tasks44','topics','work','work37']) assert.equal(availableName(n,[{code:'work',commands:true}],[]),false);
for(const t of ['/shoppinglist@other','/shoppinglist\nnote','/unknown']) assert.equal(parseCommand(t,'mybot',[],[note]),null);
assert.equal(parseCommand('/tasks2','',[],[note]).command.days,3);
assert.equal(intake.filed,0);
console.log('Offline intake and command checks passed');

// Drive the actual settings modal with minimal Obsidian controls.
const controls = {};
api.Setting = class {
	setName() { return this; }
	setDesc() { return this; }
	addText(init) {
		const field = {
			inputEl: {focus() {}, setSelectionRange() {}},
			setValue(value) { this.inputEl.value = value; return this; },
			setPlaceholder(value) { controls[value] = this; return this; },
			onChange(fn) { this.change = fn; return this; },
		};
		init(field);
		return this;
	}
	addToggle(init) {
		init({setValue() { return this; }, onChange() {}});
		return this;
	}
	addButton(init) {
		init({setButtonText() { return this; }, setCta() { return this; }, onClick(fn) { controls.save = fn; }});
		return this;
	}
};
app.vault.getMarkdownFiles = () => [file, {...file, path:'Other/Lists.md'}];
headings = [heading('Home',1,0),heading('Shopping',2,1),heading('Other',2,2)];
const modal = new mod.exports.NoteModal({app,settings,saveSettings:async()=>{}},mod.exports.createNoteCommand(),()=>{});
modal.app = app;
modal.contentEl = {addClass() {}};
modal.setTitle = modal.close = () => {};
modal.onOpen();
const suggest = modal.suggest;
suggest.setValue = value => { suggest.input.value = value; };
suggest.close = () => {};
assert.deepEqual(suggest.getSuggestions('lis'),['[[Home/Lists]]','[[Other/Lists]]']);
assert.deepEqual(suggest.getSuggestions('[[Lists#]]'),[]);
assert.deepEqual(suggest.getSuggestions('[[Home/Lists#sho]]'),['[[Home/Lists#Home#Shopping]]']);
assert.deepEqual(suggest.getSuggestions('[[Home/Lists#Home#sho]]'),['[[Home/Lists#Home#Shopping]]']);
controls['/shoppinglist'].change('/groceries');
suggest.selectSuggestion('[[Home/Lists#Home#Shopping]]');
await controls.save();
assert.deepEqual(settings.commands.notes.at(-1).headings,['Home','Shopping']);
assert.equal(settings.commands.notes.at(-1).name,'groceries');
assert.equal(settings.commands.notes.at(-1).path,file.path);
console.log('Note suggestions and settings checks passed');


// Exercise the real parser, service, writer and API adapter against in-memory storage.
settings.commands.noteLinks.enabled = false;
function validatePages() {
	for (const {rich_message} of sends) {
		const html = rich_message.html;
		assert.ok(html.replace(/<[^>]+>/g,'').replace(/&(?:amp|lt|gt);/g,'&').length <= 4000);
		assert.ok((html.match(/<(?:p|ul|li)>/g) ?? []).length <= 500);
		const stack = [];
		for (const [,close,tag] of html.matchAll(/<(\/?)(ul|li|p|b)>/g)) {
			if (close) assert.equal(stack.pop(),tag);
			else stack.push(tag);
			assert.ok(stack.length <= 16);
		}
		assert.equal(stack.length,0);
		assert.ok(html.isWellFormed());
	}
}
for (const n of [3999,4000,4001]) {
	source = '- [x] ' + 'я'.repeat(n);
	await send();
	validatePages();
	assert.equal(sends.length,n>4000?2:1);
}
source = '- [ ] ' + 'я'.repeat(3999) + '😀';
await send();
validatePages();
assert.equal(sends.length,2);
assert.equal(sends[1].rich_message.html,'<p>😀</p>');
for (const n of [1999,2000,2001,32767,32768,32769]) {
	source = '- [x] ' + '😀'.repeat(n);
	await send();
	validatePages();
	assert.equal(sends.length,Math.ceil(n/2000));
	assert.equal(sends.map(m=>m.rich_message.html).join('').match(/checkbox/g).length,1);
}
for (const n of [499,500,501]) {
	source = '- [ ] first\n' + Array.from({length:n-3},(_,i)=>'row'+i).join('\n');
	await send();
	validatePages();
	assert.equal(sends.length,n>500?2:1);
}
source = '- [ ] parent\n'+Array.from({length:600},(_,i)=>'  - ['+(i%2?'x':' ')+'] item'+i).join('\n');
const all = await send();
validatePages();
assert.deepEqual([...all.matchAll(/<input type="checkbox"( checked)?>item(\d+)/g)].map(m=>[!!m[1],+m[2]]),
	Array.from({length:600},(_,i)=>[!!(i%2),i]));
assert.ok(sends.length >= 3 && sends[1].rich_message.html.startsWith('<ul><li>…<ul><li>'));
richFailure = {status:400,text:'{"ok":false,"description":"Bad Request: cannot parse rich message"}'};
failAt=2;
await send();
assert.ok(sends[0].rich_message && sends[1].rich_message && sends[2].text);
const delivered = [sends[0].rich_message.html,...sends.slice(2).map(m=>m.text)].join('\n');
assert.deepEqual([...delivered.matchAll(/item(\d+)/g)].map(m=>+m[1]), Array.from({length:600},(_,i)=>i));
richFailure = new Error('timeout');
try {
	console.error=()=>{};
	await send();
	assert.equal(sends.length,2);
	await intake.consume([{update_id:serial,message:{chat:{id:1,type:'private'},text:'/shoppinglist'}}]);
	assert.equal(sends.length,2);
} finally { console.error=originalError; richFailure=undefined; failAt=1; }
source = Array.from({length:25},(_,i)=>'  '.repeat(i)+'- [x] item'+i).join('\n');
await send();
validatePages();
assert.equal(sends[0].rich_message.html.match(/checkbox/g).length,25);
console.log('Rich limits, deep nesting, second-page fallback and ambiguous delivery passed');

const files = new Map();
const binary = new Map();
const vault = {
	getFileByPath: path=>files.has(path)||binary.has(path)?{path,extension:path.split('.').pop()}:null,
	getAbstractFileByPath: path=>({path}),
	create: async(path,text)=>{files.set(path,text); return {path};},
	read: async file=>files.get(file.path),
	process: async(file,fn)=>{
		const text=fn(files.get(file.path));
		if (failWrite) throw new Error('disk full');
		files.set(file.path,text);
	},
	createBinary: async(path,data)=>{binary.set(path,data);return {path};},
	readBinary: async file=>binary.get(file.path),
};
vault.getAbstractFileByPath=path=>path==='media'?{path}:vault.getFileByPath(path);
const cfg = mergeSettings({});
cfg.telegram.allowedChats=[{id:1,type:'private'}];
cfg.telegram.botToken='123:fake';
cfg.intake.reaction='';
Object.assign(cfg.inbox.fallback,{path:'inbox.md',heading:'',mediaPath:'media'});
const db = new Map([['msxd-telegram-offset',10]]);
let failWrite=true, failOffset=false;
const fakeApp={vault,fileManager:{generateMarkdownLink:f=>'[['+f.path+']]'},
	loadLocalStorage:k=>structuredClone(db.get(k)),
	saveLocalStorage:(k,v)=>{
		if(failOffset && v.offset && !v.pending) throw new Error('checkpoint failed');
		db.set(k,structuredClone(v));
	}};
const receiver=()=>new IntakeService({app:fakeApp,settings:cfg});
const update=(id,text)=>({update_id:id,message:{chat:{type:'private',id:1},message_id:id,text}});
const batch=[update(9,'already acknowledged'),update(10,'first'),update(11,'second'),update(12,'third')];
const offset=()=>db.get('msxd-intake-123').offset;
await assert.rejects(receiver().consume(batch),/disk full/);
assert.equal(offset(),11);
assert.equal(files.get('inbox.md').split('\n')[0],'first');
assert.doesNotMatch(files.get('inbox.md'),/second|third|already acknowledged/);
failWrite=false;
failOffset=true;
await assert.rejects(receiver().consume(batch),/checkpoint failed/);
assert.equal(offset(),11);
assert.match(files.get('inbox.md'),/second/);
assert.ok(files.get('inbox.md').includes(db.get('msxd-intake-123').pending.marker));
failOffset=false;
await receiver().checkpoint().retryCleanup();
await receiver().consume(batch);
assert.equal(offset(),13);
assert.doesNotMatch(files.get('inbox.md'),/tvb:/);
assert.deepEqual(files.get('inbox.md').match(/first|second|third/g),['first','second','third']);
files.clear();
await receiver().consume(batch);
assert.equal(files.size,0);
await receiver().consume([{update_id:13,edited_message:{}},{update_id:14,message:{chat:{id:2,type:'private'},text:'denied'}}]);
assert.equal(offset(),15);
assert.equal(files.size,0);
const media=update(15,'caption');
media.message.document={file_id:'id',file_name:'test.jpg',file_unique_id:'unique'};
const request = api.requestUrl;
let downloadFails=true;
api.requestUrl = async ({url,body})=>{
	if(url.endsWith('/getUpdates')){
		assert.equal(JSON.parse(body).offset,0);
		return {status:200,text:'{"ok":true,"result":[]}'};
	}
	if(url.endsWith('/getFile')) return {status:200,text:'{"ok":true,"result":{"file_path":"test.jpg"}}'};
	if(downloadFails) throw new Error('network');
	return {status:200,arrayBuffer:new Uint8Array([1,2]).buffer};
};
await mod.exports.getRecentChats('123:fake');
await assert.rejects(receiver().consume([media]),/network/);
assert.equal(offset(),15);
downloadFails=false;
files.set('inbox.md','before');
failWrite=true;
await assert.rejects(receiver().consume([media]),/disk full/);
assert.equal(binary.size,1);
assert.equal(offset(),15);
failWrite=false;
await receiver().consume([media]);
assert.equal(binary.size,1);
assert.equal(offset(),16);
assert.match(files.get('inbox.md'),/caption/);
assert.doesNotMatch(files.get('inbox.md'),/tvb:/);
api.requestUrl=request;
console.log('Migration, failed batch, checkpoint recovery, note deletion, skips and media retry passed');

source = 'Body\n\n<!-- tvb:11111111-1111-1111-1111-111111111111 -->';
assert.equal(await send(),'Body');
const polling = receiver();
const polls=[];
let waits=0;
polling.wait=async()=>{waits++;failWrite=false;};
failWrite=true;
api.requestUrl=async({url,body})=>{
	assert.ok(url.endsWith('/getUpdates'));
	polls.push(JSON.parse(body).offset);
	if(polls.length===3) polling.stop();
	return {status:200,text:JSON.stringify({ok:true,result:[update(16,'retry'),update(17,'next')]})};
};
polling.start();
await polling.worker;
assert.equal(waits,1);
assert.deepEqual(polls,[16,16,18]);
assert.deepEqual(files.get('inbox.md').match(/retry|next/g),['retry','next']);
api.requestUrl=request;
const commandUpdate=update(18,'/topics');
sends.length=0;
failOffset=true;
await assert.rejects(receiver().consume([commandUpdate]),/checkpoint failed/);
failOffset=false;
await receiver().consume([commandUpdate]);
assert.equal(sends.length,1);
assert.equal(offset(),19);
cfg.intake.reaction='👍';
try {
	console.error=()=>{};
	api.requestUrl=async()=>{throw new Error('reaction failed');};
	await receiver().consume([update(19,'reaction')]);
	assert.equal(offset(),20);
} finally {api.requestUrl=request;console.error=originalError;}
console.log('Mock long polling, marker filtering, command recovery and reaction failure passed');

cfg.intake.reaction='';
const oldComment='<!-- tvb:11111111-2222-4333-8444-555555555555 -->';
const userText='Original\n<!-- personal -->\n'+oldComment+'\n';
files.set('inbox.md',userText);
files.set('untouched.md',userText);
const state=()=>db.get('msxd-intake-123');
const storedWrite=fakeApp.saveLocalStorage;
fakeApp.saveLocalStorage=(k,v)=>{
	if(v.offset===21 && !v.pending) return;
	storedWrite(k,v);
};
const incoming=update(20,'new text');
await assert.rejects(receiver().consume([incoming]),/not persisted/);
assert.equal(offset(),20);
const exact=state().pending.marker;
assert.ok(files.get('inbox.md').includes(exact));
fakeApp.saveLocalStorage=storedWrite;
const processNote=vault.process;
let cleanupCalls=0;
vault.process=async(file,fn)=>{
	assert.equal(file.path,'inbox.md');
	assert.equal(offset(),21);
	cleanupCalls++;
	throw new Error('cleanup interrupted');
};
const warn=console.warn;
try {
	console.warn=()=>{};
	await receiver().consume([incoming]);
} finally { console.warn=warn; }
assert.equal(cleanupCalls,1);
assert.deepEqual(state().cleanup,[{path:'inbox.md',marker:exact}]);
assert.equal(offset(),21);
await receiver().consume([incoming]);
assert.equal(cleanupCalls,1);
assert.ok(files.get('inbox.md').includes(exact));
files.set('inbox.md',files.get('inbox.md')+'\nUser addition\n');
vault.process=processNote;
const restarted=receiver();
api.requestUrl=async({url,body})=>{
	assert.ok(url.endsWith('/getUpdates'));
	assert.equal(JSON.parse(body).offset,21);
	restarted.stop();
	return {status:200,text:'{"ok":true,"result":[]}'};
};
restarted.start();
await restarted.worker;
api.requestUrl=request;
assert.deepEqual(state().cleanup,[]);
assert.equal(files.get('inbox.md'),userText+'\nnew text\n\nUser addition\n');
assert.equal(files.get('untouched.md'),userText);
const after=update(21,'after cleanup');
fakeApp.saveLocalStorage=(k,v)=>{
	if(v.offset===22 && !v.cleanup?.length) throw new Error('failed to clear job');
	storedWrite(k,v);
};
try {console.warn=()=>{};await receiver().consume([after]);} finally {console.warn=warn;}
assert.equal(offset(),22);
assert.equal(state().cleanup.length,1);
assert.ok(!files.get('inbox.md').includes(state().cleanup[0].marker));
fakeApp.saveLocalStorage=storedWrite;
await receiver().checkpoint().retryCleanup();
await receiver().consume([after]);
assert.deepEqual(state().cleanup,[]);
assert.equal(files.get('inbox.md').match(/after cleanup/g).length,1);
assert.equal(files.get('inbox.md').match(/<!-- tvb:/g).length,1);
source='- [ ] Keep\n'+oldComment+'\n<!-- personal -->';
const safeReply=await send();
assert.doesNotMatch(safeReply,/tvb:/);
assert.match(safeReply,/personal/);
console.log('Temporary marker lifecycle, cleanup restart, failed job removal and comment preservation passed');

cfg.inbox.fallback.path='incoming.MD';
files.set('incoming.MD','<!-- user -->\n');
const refused=update(22,'keep caption');
refused.message.document=media.message.document;
const nextUpdate=update(23,'after rejected attachment');
const refusal=(status,description,code=status)=>({status,text:JSON.stringify({ok:false,error_code:code,description})});
const tooBig='Bad Request: file is too big';
const savedNoticeCount=notices.length;
for(const failure of [
	refusal(429,tooBig),refusal(500,tooBig),refusal(400,tooBig,429),
	refusal(400,'Bad Request: temporary file server error'),refusal(404,'Not Found'),
	{status:400,text:'Bad Request: file is too big'},new Error(tooBig)
]){
	api.requestUrl=async()=>{if(failure instanceof Error) throw failure;return failure;};
	await assert.rejects(receiver().consume([refused,nextUpdate]));
	assert.equal(offset(),22);
	assert.equal(files.get('incoming.MD'),'<!-- user -->\n');
}
api.requestUrl=async()=>refusal(400,tooBig);
failWrite=true;
await assert.rejects(receiver().consume([refused,nextUpdate]),/disk full/);
assert.equal(offset(),22);
assert.equal(notices.length,savedNoticeCount);
failWrite=false;
await receiver().consume([refused,nextUpdate]);
assert.equal(offset(),24);
assert.match(files.get('incoming.MD'),/<!-- user -->[\s\S]*Attachment skipped \(document\)[\s\S]*keep caption[\s\S]*after rejected attachment/);
assert.doesNotMatch(files.get('incoming.MD'),/tvb:/);
assert.equal(notices.length,savedNoticeCount+1);
assert.match(notices.at(-1),/download limit.*resend a smaller file/);
await receiver().consume([refused,nextUpdate]);
assert.equal(notices.length,savedNoticeCount+1);
const noCaption=update(24,'');
noCaption.message.document=media.message.document;
api.requestUrl=async({url})=>url.endsWith('/getFile')
	? {status:200,text:'{"ok":true,"result":{"file_path":"test.jpg"}}'}
	: refusal(400,tooBig);
await receiver().consume([noCaption]);
assert.equal(offset(),25);
assert.equal(files.get('incoming.MD').match(/Attachment skipped/g).length,2);
api.requestUrl=async()=>refusal(400,'Bad Request: invalid file_id');
await receiver().consume([{...noCaption,update_id:25}]);
assert.equal(offset(),26);
assert.match(notices.at(-1),/identifier.*upload/);
assert.doesNotMatch(files.get('incoming.MD'),/tvb:/);
api.requestUrl=request;
const oldPath=file.path;
file.path=target.path='incoming.MD';
file.extension='MD';
source='uppercase note\n'+oldComment+'\n<!-- user -->';
assert.equal(await send(),'uppercase note\n&lt;!-- user --&gt;');
file.path=target.path=oldPath;
file.extension='md';
console.log('Explicit refusal, ambiguous errors, failed writes, caption, queue progress and uppercase Markdown passed');
