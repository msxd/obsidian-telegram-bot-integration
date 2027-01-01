import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const bundle = buildSync({
	stdin: {
		contents: "export * from './src/intake/service'; export * from './src/telegram/api'; export * from './src/commands/parse'; export * from './src/commands/hints'; export * from './src/settings'; export * from './src/ui/token-section'; export * from './src/ui/commands-section'; export * from './src/ui/note-modal'; export * from './src/ui/command-menu-modal';",
		resolveDir: process.cwd(),
	},
	bundle: true, write: false, external: ['obsidian'], format: 'cjs', platform: 'node',
});
const sends = [];
let richFailure, failAt=1;
const notices = [];
const api = {
	normalizePath:s=>s,
	moment:()=>({days:0,startOf(){return this;},add(n){this.days+=n;return this;},format(){return new Date(Date.UTC(2027,0,1+this.days)).toISOString().slice(0,10);},diff(){return 0;}}),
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
const { menuRows, overrides, menuProblem, CommandMenuModal } = mod.exports;
assert.ok(buildCommandHints(menuRows(settings.commands)).some(h=>h.command === note.name));
const hiddenNote = mergeSettings({commands:{notes:[{...note,menu:false}]}}).commands;
assert.ok(!buildCommandHints(menuRows(hiddenNote)).some(h=>h.command === note.name));
settings.commands.menu = hiddenNote.menu;
assert.match(await send(), /plain note/);
settings.commands.menu = {};
for(const n of ['tasks','tasks44','topics','work','work37']) assert.equal(availableName(n,[{code:'work',commands:true}],[]),false);
for(const t of ['/shoppinglist@other','/shoppinglist\nnote','/unknown']) assert.equal(parseCommand(t,'mybot',[],[note]),null);
assert.equal(parseCommand('/tasks2','',[],[note]).command.days,3);
assert.equal(intake.filed,0);
console.log('Offline intake and command checks passed');

// Drive the actual settings modal with minimal Obsidian controls.
const controls = {};
api.Setting = class {
	settingEl={};
	setName(name) { this.label=name; return this; }
	addDropdown(init){
		const field={addOptions(){return this;},setValue(v){this.value=v;return this;},onChange(fn){this.change=fn;return this;}};
		controls[this.label]=field;
		init(field);
		return this;
	}
	setDesc() { return this; }
	addText(init) {
		const field = {
			inputEl: {focus() {}, setSelectionRange() {}},
			setValue(value) { this.inputEl.value = value; return this; },
			setPlaceholder(value) { controls[value] = this; return this; },
			onChange(fn) { this.change = fn; return this; },
		};
		controls[this.label]=field;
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
const warningBox = {setText(text){this.text=text;}};
modal.contentEl = {addClass() {},createDiv(){return warningBox;}};
modal.setTitle = modal.close = () => {};
modal.onOpen();
const suggest = modal.suggest;
suggest.setValue = value => { suggest.input.value = value; };
suggest.close = () => {};
assert.deepEqual(suggest.getSuggestions('lis'),['[[Home/Lists]]','[[Other/Lists]]']);
assert.deepEqual(suggest.getSuggestions('[[Lists#]]'),[]);
assert.deepEqual(suggest.getSuggestions('[[Home/Lists#sho]]'),['[[Home/Lists#Home#Shopping]]']);
assert.deepEqual(suggest.getSuggestions('[[Home/Lists#Home#sho]]'),['[[Home/Lists#Home#Shopping]]']);
controls['/shoppinglist'].change('/groceries2');
assert.equal(warningBox.text,undefined);
settings.commands.topics=[{code:'work',commands:true,id:'w',path:''}];
controls['/shoppinglist'].change('/work2');
await controls.save();
assert.match(notices.at(-1),/unused command/);
settings.commands.topics=[];
controls['/shoppinglist'].change('/groceries2');
suggest.selectSuggestion('[[Home/Lists#Home#Shopping]]');
assert.equal(controls['Task status'].value,'all');
controls['Task status'].change('open');
controls['Due date'].change('undated');
controls['Due through'].change('custom');
await controls.save();
assert.match(notices.at(-1),/no cutoff/);
controls['Due date'].change('dated');
controls['Days from today'].change('-1');
await controls.save();
assert.match(notices.at(-1),/whole number/);
controls['Days from today'].change('2');
await controls.save();
assert.deepEqual(settings.commands.notes.at(-1).headings,['Home','Shopping']);
assert.equal(settings.commands.notes.at(-1).name,'groceries2');
assert.equal(settings.commands.notes.at(-1).path,file.path);
console.log('Note suggestions and settings checks passed');
{
	const saved=mergeSettings(settings).commands.notes.at(-1);
	assert.deepEqual(saved.filters,{done:false,dated:true,days:2});
	assert.deepEqual(mergeSettings({commands:{notes:[note]}}).commands.notes[0].filters,{});
	const prior=source, outline=headings;
	source=['# Home','## Shopping','Ordinary <text>','- [ ] Root 📅 2026-12-31',
		'  - [ ] Earlier 📅 2027-01-01','  - [x] Hidden 📅 2027-01-01',
		'    - [ ] Child 📅 2027-01-02','      - [ ] Leaf 📅 2027-01-03',
		'- [ ] TooLate 📅 2027-01-04','- [ ] Undated ⏳ 2027-01-01',
		'~~~','- [x] Literal','~~~','End text','## Other','Private'].join('\n');
	headings=[heading('Home',1,0),heading('Shopping',2,1),heading('Other',2,14)];
	const filtered=settings.commands.notes.at(-1);
	const result=await send('/groceries2');
	for(const part of ['Shopping','Ordinary &lt;text&gt;','Root','Earlier','Literal','End text']) assert.ok(result.includes(part),result);
	assert.doesNotMatch(result,/Hidden|Child|Leaf|TooLate|Undated|Private/);
	richFailure={status:400,text:'{"ok":false,"description":"Bad Request: message is too long"}'};
	await send('/groceries2');
	assert.ok(sends.length>1);
	const plain=sends.slice(1).map(m=>m.text).join('');
	assert.match(plain,/Earlier/);
	assert.doesNotMatch(plain,/Hidden|Child|Leaf|Undated|TooLate/);
	richFailure=undefined;
	filtered.filters={days:0};
	const today=await send('/groceries2');
	assert.match(today,/Root/);
	assert.match(today,/Earlier/);
	assert.doesNotMatch(today,/Child|Leaf|Undated/);
	filtered.filters={days:1};
	const tomorrow=await send('/groceries2');
	assert.match(tomorrow,/Child/);
	assert.doesNotMatch(tomorrow,/Leaf/);
	filtered.filters={done:true,dated:true};
	assert.match(await send('/groceries2'),/checked>Hidden/);
	filtered.filters={dated:false};
	const undated=await send('/groceries2');
	assert.match(undated,/Undated/);
	assert.doesNotMatch(undated,/Child|Hidden/);
	filtered.headings=[];
	filtered.filters={done:false};
	source=['Intro','- [ ] Main','  - [X] Closed','    Explanation','','    - [ ] Child',
		'      - [ ] Leaf','  - [ ] Sibling','    - [ ] KeepNested','- [-] Cancelled',
		'\t- [ ] CancelChild','1. [x] Numbered','   - [ ] NumberChild','- [ ] Plain','End text'].join('\n');
	headings=[];
	for(const fallback of [false,true]){
		richFailure=fallback?{status:400,text:'{"ok":false,"description":"Bad Request: message is too long"}'}:undefined;
		const reply=await send('/groceries2');
		const output=fallback?sends.slice(1).map(m=>m.text).join(''):reply;
		assert.doesNotMatch(output,/Closed|Child|Leaf|Cancelled|Numbered/);
		assert.match(output,/Intro.*Main.*Explanation.*Sibling.*KeepNested.*Plain.*End text/s);
		if(!fallback) assert.match(output,/Sibling<ul><li><input type="checkbox">KeepNested/);
		filtered.filters={};
		const full=await send('/groceries2');
		assert.match(fallback?sends.slice(1).map(m=>m.text).join(''):full,/Closed.*Child.*Leaf.*Sibling.*CancelChild.*NumberChild/s);
		filtered.filters={done:false};
	}
	richFailure=undefined;
	filtered.filters={done:false,dated:true};
	source='- [ ] Undated\n  - [ ] Dated 📅 2027-01-01';
	const datedChild=await send('/groceries2');
	assert.match(datedChild,/Dated/);
	assert.doesNotMatch(datedChild,/Undated/);
	filtered.filters={done:false};
	source=Array.from({length:600},(_,i)=>'- [x] Skip'+i+'\n  - [ ] SkipChild'+i+'\n- [ ] Keep'+i).join('\n');
	headings=[];
	const long=await send('/groceries2');
	assert.ok(sends.length>1);
	assert.doesNotMatch(long,/Skip/);
	assert.deepEqual([...long.matchAll(/Keep(\d+)/g)].map(m=>Number(m[1])),Array.from({length:600},(_,i)=>i));
	validatePages();
	source=prior;
	headings=outline;
	console.log('Note filters, cutoff boundaries, hidden parents, code, migration and paging passed');
}


{
	const buttons=[];
	const groups=[];
	const rows=[];
	const fragments=[];
	globalThis.createDiv=()=>({children:[]});
	globalThis.createFragment=fn=>fn({createDiv:o=>{if(o.text) fragments.push(o.text);return {setText(){},toggleClass(){}};}});
	api.SettingGroup=class {
		constructor(parent){
			const group={detach(){},setAttribute(key){this[key]=true;}};
			parent.children.push(group);
			groups.push(group);
		}
		setHeading(){return this;}
		addSetting(init){
			const row=new class extends api.Setting {
				setDesc(d){this.desc=d;return this;}
				settingEl={addClass(){}};
				addButton(fn){
					fn({setButtonText(t){this.text=t;return this;},setCta(){return this;},
						onClick(action){actions[this.text]=action;if(this.text==='Remove') buttons.push(action);}});
					return this;
				}
				addToggle(){}
				addExtraButton(){}
			};
			init(row);
			rows.push(row);
			return this;
		}
	};
	const actions={};
	let opened;
	api.Modal.prototype.open=function(){
		opened=this;
		this.setTitle=t=>{this.title=t;};
		this.contentEl={addClass(){},insertBefore(){},empty(){}};
		this.onOpen();
	};
	api.AbstractInputSuggest.prototype.close=function(){};
	const state=mergeSettings({commands:{
		notes:[{...note,menu:false},{...note,id:'b',name:'other',menu:false}],
		topics:[{id:'t',code:'work',path:''}],
	}});
	const {commands}=state;
	let resolve, reject, calls=0;
	const owner={settings:state,app,saveSettings(){
		calls++;
		return new Promise((ok,fail)=>{resolve=ok;reject=fail;});
	}};
	const section=new mod.exports.TokenSection(owner);
	section.render({children:[]});
	assert.equal(groups.length,1);
	assert.deepEqual(rows.map(r=>r.label),['Bot token','Task reports','Note sharing','Telegram menu']);
	assert.ok(rows.slice(1).every(r=>r.desc.length>0));
	assert.deepEqual(Object.keys(actions),['Check token','Commands','Note Commands','Manage commands']);
	actions['Note Commands']();
	assert.equal(opened.title,'Note Commands');
	groups.shift();
	const [first,second]=buttons;
	const pending=first();
	assert.ok(groups.every(g=>g.inert));
	await second();
	assert.equal(calls,1);
	assert.deepEqual(commands.notes.map(n=>n.id),['b']);
	assert.deepEqual(commands.menu,{'note:b':{visible:false}});
	resolve();
	await pending;
	assert.ok(!groups.at(-1).inert);
	const stale=renderTestMenu(owner);
	const manage=actions['Manage commands'];
	const failed=buttons.at(-1)();
	manage();
	const direct=new CommandMenuModal(owner);
	let closed=false;
	direct.close=()=>{closed=true;};
	direct.onOpen();
	assert.equal(closed,true);
	await stale.click('Save');
	await stale.click('Apply to Telegram');
	assert.equal(calls,2);
	reject(new Error('disk'));
	await failed;
	assert.deepEqual(commands.notes.map(n=>n.id),['b']);
	assert.deepEqual(commands.menu,{'note:b':{visible:false}});
	assert.ok(!groups.at(-1).inert);
	const restored=renderTestMenu(owner);
	const hidden=restored.boxes.at(-1);
	assert.equal(hidden.checked,false);
	hidden.checked=true;
	hidden.onchange();
	const saving=restored.click('Save');
	await second();
	assert.equal(calls,3);
	reject(new Error('disk again'));
	await saving;
	assert.deepEqual(commands.notes.map(n=>n.id),['b']);
	assert.deepEqual(commands.menu,{'note:b':{visible:false}});
	assert.equal(renderTestMenu(owner).boxes.at(-1).checked,false);
	console.log('Removal and menu save double failure passed');
	const retry=second();
	resolve();
	await retry;
	assert.deepEqual(commands.notes,[]);
	assert.deepEqual(commands.menu,{});
	actions.Commands();
	assert.equal(opened.title,'Commands');
	const target=controls['Folder or [[note#heading]]'];
	const picker=opened.suggestions[0];
	assert.deepEqual(picker.getSuggestions('lis'),['[[Home/Lists]]','[[Other/Lists]]']);
	const choices=picker.getSuggestions('[[Home/Lists#Home#sho]]');
	assert.deepEqual(choices,['[[Home/Lists#Home#Shopping]]']);
	picker.setValue=value=>{target.inputEl.value=value;};
	picker.selectSuggestion(choices[0]);
	assert.equal(commands.topics[0].path,choices[0]);
	resolve();
	await Promise.resolve();
	const oldSource=source, oldHeads=headings, oldCache=app.metadataCache.getFileCache;
	api.TFile=class {};
	api.TFolder=class {};
	const taskFile=Object.assign(new api.TFile(),file);
	app.vault.getAbstractFileByPath=p=>p===file.path?taskFile:null;
	app.vault.cachedRead=async()=>source;
	app.metadataCache.getFileCache=()=>({headings,listItems:[{task:' '}]});
	settings.commands.topics=mergeSettings(state).commands.topics;
	source=['# Home','- [ ] Outside 📅 2027-01-01','## Shopping','- [ ] Milk 📅 2027-01-01',
		'### Fruit','- [ ] Apple 📅 2027-01-01','- [x] Done 📅 2027-01-01','- [ ] Later 📅 2027-02-01',
		'## Other','- [ ] Private 📅 2027-01-01'].join('\n');
	headings=[heading('Home',1,0),heading('Shopping',2,2),heading('Fruit',3,4),heading('Other',2,8)];
	for(const command of ['/work','/work2','/tasks 3 work']){
		const reply=await send(command);
		assert.match(reply,/Milk/);
		assert.match(reply,/Apple/);
		assert.doesNotMatch(reply,/Outside|Private|Done|Later/);
	}
	assert.equal(await send('/work',2),'');
	headings.pop();
	assert.match(await send('/work'),/section changed/);
	headings.push(heading('Shopping',2,8));
	assert.match(await send('/work'),/ambiguous/);
	settings.commands.topics[0].path=file.path;
	assert.match(await send('/work'),/Outside/);
	settings.commands.topics[0].path='[[Home/Lists]]';
	assert.match(await send('/work'),/Private/);
	settings.commands.topics[0].path='Home';
	api.Vault={recurseChildren:(_,visit)=>visit(taskFile)};
	app.vault.getAbstractFileByPath=p=>p==='Home'?new api.TFolder():taskFile;
	assert.match(await send('/work'),/Outside/);
	settings.commands.topics=[];
	console.log('Topic picker, nested scope, dates, permissions, stale outline, file and folder passed');
	source=oldSource;
	headings=oldHeads;
	app.metadataCache.getFileCache=oldCache;
	delete app.vault.getAbstractFileByPath;
	delete app.vault.cachedRead;
	controls.Code.change('work2');
	assert.equal(commands.topics[0].code,'work2');
	assert.ok(fragments.some(t=>t.includes('task period')));
	resolve();
	delete globalThis.createDiv;
	delete globalThis.createFragment;
	console.log('Rapid removal, rollback, retry and numeric suffix warnings passed');
}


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

// Command preferences belong to IDs, independent of spelling and availability.
{
	const commands = mergeSettings({commands:{
		topics:[{id:'w',code:'work',path:'Work',commands:true}], notes:[{...note,name:'list'}],
	}}).commands;
	const rows = menuRows(commands);
	assert.equal(rows.length,10);
	rows.find(r=>r.command==='work2').visible=false;
	rows.find(r=>r.command==='list').description='Groceries';
	commands.menu=overrides(rows,{});
	commands.topics[0].commands=false;
	commands.menu=overrides(menuRows(commands),commands.menu);
	commands.topics[0].commands=true;
	commands.topics[0].code='office';
	commands.notes[0].name='shopping';
	const renamed=menuRows(mergeSettings({commands}).commands);
	assert.equal(renamed.find(r=>r.command==='shopping').description,'Groceries');
	assert.equal(renamed.find(r=>r.command==='office2').visible,false);
	assert.ok(parseCommand('/office2','',commands.topics,commands.notes));
	assert.deepEqual(mergeSettings({commands:{menu:commands.menu}}).commands.menu,{});
	commands.topics.push({id:'other',code:'office2',commands:true});
	assert.deepEqual(menuRows(commands).filter(r=>r.command==='office2').map(r=>r.key),['topic:other:base']);
	commands.topics[0].code='a'.repeat(32);
	assert.equal(menuRows(commands).find(r=>r.command.length===33).visible,false);
	const many=Array.from({length:100},(_,i)=>({...rows[0],command:'c'+i}));
	many[0].description='😀'.repeat(256);
	assert.equal(menuProblem(many),'');
	assert.match(menuProblem([...many,rows[0]]),/100/);
	for(const invalid of ['  ','x\ny','😀'.repeat(257)]) {
		assert.ok(menuProblem([{...rows[0],description:invalid}]));
	}
}

// Exercise the real modal, persistence and API adapter without a network.
{
	const state=mergeSettings({});
	const calls=[];
	let saves=0, failSave=false, failRemote=false;
	const plugin={settings:state,async saveSettings(){
		if(failSave) throw new Error('disk');
		saves++;
	}};
	api.requestUrl=async({url,body})=>{
		calls.push([url.split('/').pop(),JSON.parse(body || '{}')]);
		if(failRemote) throw new Error(url);
		return {status:200,text:'{"ok":true,"result":true}'};
	};
	const apply='Apply to Telegram';
	const openMenu=()=>renderTestMenu(plugin);
	let ui=openMenu();
	const original=ui.input.value;
	ui.input.value='Custom';
	ui.input.oninput();
	ui.click('Reset');
	assert.equal(ui.input.value,original);
	ui.input.value='Discard';
	ui.input.oninput();
	ui.click('Cancel');
	assert.equal(saves,0);
	ui=openMenu();
	assert.equal(ui.input.value,original);
	ui.boxes[1].checked=false;
	ui.boxes[1].onchange();
	ui.input.value='Today';
	ui.input.oninput();
	await ui.click(apply);
	assert.equal(saves,0);
	await ui.click('Save');
	assert.equal(saves,1);
	ui=openMenu();
	assert.equal(ui.boxes[1].checked,false);
	assert.equal(ui.input.value,'Today');
	state.telegram.botToken='123456:'+'A'.repeat(35);
	ui.input.value='Now';
	ui.input.oninput();
	failSave=true;
	await ui.click(apply);
	assert.equal(state.commands.menu['builtin:tasks'].description,'Today');
	assert.equal(calls.length,0);
	failSave=false;
	failRemote=true;
	await ui.click(apply);
	assert.equal(state.commands.menu['builtin:tasks'].description,'Now');
	assert.ok(!notices.at(-1).includes(state.telegram.botToken));
	failRemote=false;
	const preview=ui.preview.children.map(e=>e.text);
	await Promise.all([ui.click(apply),ui.click(apply)]);
	assert.equal(calls.length,2);
	assert.equal(calls[1][0],'setMyCommands');
	assert.deepEqual(calls[1][1].commands.map(c=>'/'+c.command+' — '+c.description),preview);
	assert.equal(preview.length,4);
	ui=openMenu();
	for(const box of ui.boxes){box.checked=false;box.onchange();}
	await ui.click(apply);
	assert.equal(calls.at(-1)[0],'deleteMyCommands');
	assert.ok(parseCommand('/tasks','',[],[]));
	api.requestUrl=request;
}
console.log('Command menu migration, identity, limits, preview, persistence and mocked registration passed');

function renderTestMenu(plugin){
	const elements=[];
	function make(tag,options={}){
		const e={tag,...options,children:[],setText(t){this.text=t;},toggleClass(){},
			empty(){this.children=[];this.text='';},
			createEl(t,o){const child=make(t,o);this.children.push(child);return child;},
			createDiv(o){return this.createEl('div',o);}};
		elements.push(e);
		return e;
	}
	const modal=new CommandMenuModal(plugin);
	modal.setTitle=()=>{};
	modal.contentEl=make('root');
	modal.close=()=>modal.onClose();
	modal.onOpen();
	return {
		click:text=>elements.find(e=>e.tag==='button'&&e.text===text).onclick(),
		boxes:elements.filter(e=>e.type==='checkbox'),
		input:elements.find(e=>e.type==='text'),
		preview:elements.find(e=>e.cls?.includes('msxd-menu-preview')),
	};
}
