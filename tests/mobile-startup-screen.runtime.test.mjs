import { mobileUiMock } from './helpers/mobile-ui-mock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// Resolve mobile first, then parent/root: both CI installation layouts are supported.
const requireTestDependency=createRequire(new URL('../mobile/package.json',import.meta.url));
const ts=requireTestDependency('typescript');
const sourceUrl=new URL('../mobile/src/features/startup/startup-screen.tsx',import.meta.url);
const source=readFileSync(sourceUrl,'utf8');
const artworkUrl=new URL('../mobile/assets/brand/startup-planner.jpg',import.meta.url).href;
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function harness(viewport={width:393,height:768}){
 let states=[],effects=[],cursor=0,ec=0,timers=new Set();
 const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},useEffect(effect,deps){const i=ec++;const old=effects[i];if(!old||deps.some((v,j)=>v!==old.deps[j])){old?.cleanup?.();effects[i]={deps,cleanup:effect()};}}};
 const module={exports:{}};
 const native={View:'View',Text:'Text',Image:'Image',ScrollView:'ScrollView',ActivityIndicator:'Spinner',StyleSheet:{create:x=>x},useWindowDimensions:()=>viewport};
 function requireStartup(name) {
   if (name==='react') return react;
   if (name==='react-native') return native;
   if (name==='react/jsx-runtime') {
     const jsx=(type,props)=>({type,props});
     return {jsx,jsxs:jsx,Fragment:'Fragment'};
   }
   if (name==='expo-status-bar') return {StatusBar:'StatusBar'};
   if (name==='react-native-safe-area-context') return {SafeAreaView:'SafeAreaView'};
   if (name.endsWith('.jpg')) return new URL(name,sourceUrl).href;
   return mobileUiMock(name,native)??requireTestDependency(name);
 }
 new Function('require','exports','setTimeout','clearTimeout',compiled)(requireStartup,module.exports,fn=>{timers.add(fn);return fn;},fn=>timers.delete(fn));
 return {render(props={}){cursor=0;ec=0;return module.exports.StartupScreen(props);},expire(){for(const fn of [...timers]){timers.delete(fn);fn();}},get pending(){return timers.size;}};
}
function flatten(node){return !node||typeof node!=='object'?[]:[node,...[node.props?.children].flat(Infinity).flatMap(flatten)];}
test('startup shows the brand above the artwork and puts progress below the artwork inside the safe area',()=>{
 const h=harness();
 const stages=[
   ['account','내 업무공간에 연결하고 있어요'],
   ['briefing','오늘의 업무와 일정을 준비하고 있어요'],
 ];
 for(const [stage,message] of stages){
   const screen=h.render({stage});
   assert.equal(screen.type,'SafeAreaView');
   const nodes=flatten(screen);
   const artwork=nodes.find(n=>n.type==='Image');
   assert.equal(artwork?.props.source,artworkUrl);
   assert.deepEqual(nodes.filter(n=>n.type==='Text').map(n=>n.props.children),[
     '업무수첩','당신의 하루를 놓치지 않도록.',message,
   ]);
   const status=nodes.find(n=>n.props.accessibilityLiveRegion==='polite');
   assert.equal(status?.props.children,message);
   const [hero,footer]=nodes.find(n=>n.type==='ScrollView').props.children;
   assert.equal(hero.props.style.flexGrow,1);
   assert.ok(flatten(hero).includes(artwork));
   assert.ok(flatten(footer).includes(status));
 }
});
test('startup constrains the illustration to the viewport on a short phone and a wide display',()=>{
 for(const viewport of [{width:320,height:480},{width:393,height:768},{width:1024,height:900}]){
   const image=flatten(harness(viewport).render()).find(n=>n.type==='Image');
   const {width,height}=Object.assign({},...[image.props.style].flat());
   assert.ok(width>0 && width<=viewport.width-48 && width<=440);
   assert.ok(height>0 && height<=viewport.height*0.38);
   assert.ok(Math.abs(height-width*0.75)<=1);
 }
});
test('slow restore shows retry, retry resets spinner and watchdog without an artificial minimum wait',()=>{
 const h=harness();let retries=0;const props={onRetry:()=>retries++};
 assert.ok(flatten(h.render(props)).some(n=>n.type==='Spinner'));
 h.expire();let tree=h.render(props);assert.ok(flatten(tree).some(n=>n.props?.title==='다시 시도'));
 flatten(tree).find(n=>n.props?.title==='다시 시도').props.onPress();
 tree=h.render(props);assert.equal(retries,1);assert.ok(flatten(tree).some(n=>n.type==='Spinner'));assert.equal(h.pending,1);
});
test('failure has retry and logout, never a spinner; initial screen does not fabricate empty schedules',()=>{
 const h=harness();const tree=h.render({error:'offline',onRetry(){},onSignOut(){}});const nodes=flatten(tree);
 assert.ok(nodes.some(n=>n.props?.title==='다시 시도'));assert.ok(nodes.some(n=>n.props?.title==='로그아웃'));assert.equal(nodes.some(n=>n.type==='Spinner'),false);
 assert.ok(nodes.findIndex(n=>n.props?.title==='다시 시도')<nodes.findIndex(n=>n.type==='Image'));
});
