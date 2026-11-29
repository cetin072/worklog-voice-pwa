import { mobileUiMock } from './helpers/mobile-ui-mock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const model = await import('../mobile/src/features/subscriptions/subscription-model.ts');
const store = await import('../mobile/src/features/subscriptions/subscription-store.ts');
const { mobileThemeForMode } = await import('../mobile/src/ui/theme.ts');const mobileTheme = mobileThemeForMode('light');
const ts = createRequire(new URL('../mobile/package.json',import.meta.url))('typescript');
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree==='object' ? [tree,...nodes(tree.props?.children)] : [];
const words = tree => Array.isArray(tree) ? tree.map(words).join(' ') : tree && typeof tree==='object' ? words(tree.props?.children) : String(tree??'');
const draft = { name:'합성 서비스',amountText:'12000',cycle:'monthly',scope:'business',billingAnchorDate:'2026-11-15',cancelDeadline:'' };
function form() {
 const state=[];let cursor=0,saved;
 const React={createElement(type,props,...children){return typeof type==='function'?type({...props,children}):{type,props:{...props,children}};},useState(initial){const i=cursor++;if(!(i in state))state[i]=initial;return[state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v;}];}};
 const native={Platform:{OS:'android'},StyleSheet:{create:s=>s},View:'View',Text:'Text',TextInput:'TextInput',Pressable:'Pressable'};
 const exp={};const js=ts.transpileModule(readFileSync('mobile/src/features/subscriptions/subscription-form.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS}}).outputText;
 new Function('React','require','exports',js)(React,n=>mobileUiMock(n,native)??(n==='react'?React:n==='react-native'?native:n.includes('subscription-model')?model:n.includes('theme')?{mobileTheme}:{default:'DateTimePicker'}),exp);
 const props={initial:{...draft,paymentMethod:'',paymentName:''},busy:false,isNew:true,onSave:v=>{saved=v;},onCancel(){}};
 return {render(){cursor=0;return exp.SubscriptionForm(props);},saved:()=>saved,draftFrom:exp.draftFromSubscription};
}
test('실제 구독 폼에서 카드명 입력·저장, 자동이체 변경 시 이전 카드명 제거',()=>{
 const h=form();const button=text=>nodes(h.render()).find(n=>n.type==='Pressable'&&words(n).trim()===text);
 assert.equal(nodes(h.render()).some(n=>n.props?.accessibilityLabel==='결제수단 이름'),false);
 button('카드').props.onPress();nodes(h.render()).find(n=>n.props?.accessibilityLabel==='결제수단 이름').props.onChangeText('삼성카드 · 업무용');
 button('저장').props.onPress();assert.equal(h.saved().paymentMethod,'card');assert.equal(h.saved().paymentName,'삼성카드 · 업무용');
 nodes(h.render()).find(n=>n.props?.accessibilityLabel==='결제수단 (선택) 자동이체').props.onPress();assert.equal(nodes(h.render()).find(n=>n.props?.accessibilityLabel==='결제수단 이름').props.value,'');
 nodes(h.render()).find(n=>n.props?.accessibilityLabel==='결제수단 이름').props.onChangeText('국민은행 · 사업용');button('저장').props.onPress();assert.equal(h.saved().paymentMethod,'bank_transfer');
 button('미등록').props.onPress();button('저장').props.onPress();assert.equal(h.saved().paymentMethod,null);assert.equal(h.saved().paymentName,null);
});
test('서버 행·수정 초안·목록 표시까지 결제수단이 유지되고 미등록은 빈 표시',()=>{
 const row={id:'s1',name:'합성 서비스',amount_krw:12000,billing_cycle:'monthly',scope:'business',billing_anchor_date:'2026-11-15',payment_method:'card',payment_name:'삼성카드'};
 const sub=store.subscriptionFromRow(row);assert.equal(sub.paymentName,'삼성카드');assert.equal(form().draftFrom(sub,'2026-11-09','personal').paymentName,'삼성카드');
 assert.equal(model.subscriptionPaymentLabel(sub),'카드 · 삼성카드');assert.equal(model.subscriptionPaymentLabel({}),'');
 assert.equal(model.validateSubscriptionDraft({...draft,paymentMethod:'card',paymentName:'가'.repeat(61)}).ok,false);
});
test('선택 결제수단을 한 번의 저장 요청에 보내고 결제수단 변경·비우기도 전달',async()=>{
 let sent;
 const returned={id:'s1',name:'합성 서비스',amount_krw:12000,billing_cycle:'monthly',scope:'business',billing_anchor_date:'2026-11-15',payment_method:'card',payment_name:'삼성카드'};
 const b={select(){return b;},insert(v){sent=v;return b;},single:async()=>({data:returned,error:null})};
 const input=model.validateSubscriptionDraft({...draft,paymentMethod:'card',paymentName:'삼성카드'}).value;
 const sub=await store.createSubscription({from:()=>b},input);assert.equal(sent.payment_method,'card');assert.equal(sent.payment_name,'삼성카드');assert.equal(sub.paymentName,'삼성카드');assert.equal('user_id' in sent,false);
});

test('월 예상 지출과 연 환산 구별, 보험 해지 후보 제외, 현재 납부 회차 유지', () => {
 const base=store.subscriptionFromRow({id:'s',name:'보험',amount_krw:120000,billing_cycle:'monthly',scope:'personal',billing_anchor_date:'2026-11-15',expense_kind:'insurance',created_at:'2026-01-01T00:00:00Z'});
 assert.equal(model.isCancelCandidate(base,'2026-11-30'),false);
 const annual={...base,cycle:'yearly',amountKrw:240000,billingAnchorDate:'2026-12-01'};
 assert.equal(model.expectedExpenseForMonth([base,annual],'2026-11-30'),120000);
 assert.equal(model.expectedExpenseForMonth([base,annual],'2026-12-01'),360000);
 assert.equal(model.paymentConfirmationDate(base,'2026-11-30'),'2026-11-15');
 assert.equal(model.paymentConfirmationDate({...base,billingAnchorDate:'2024-01-31'},'2026-03-01'),'2026-02-28');
});
test('납부 성공 응답 유실 후 서버의 동일 회차를 읽어 확인하고 원본 재요청하지 않음', async () => {
 let writes=0; const receipt={subscription_id:'s',due_date:'2026-11-15',name:'보험',amount_krw:120000,confirmed_at:'2026-11-15T00:00:00Z'};
 const b={select(){return b;},eq(){return b;},maybeSingle:async()=>({data:receipt,error:null})};
 const client={rpc:async()=>{writes++;throw Error('timeout');},from:()=>b};
 assert.deepEqual(await store.confirmSubscriptionPayment(client,'s','2026-11-15'),receipt);assert.equal(writes,1);
 b.maybeSingle=async()=>({data:null,error:null});await assert.rejects(store.confirmSubscriptionPayment(client,'s','2026-11-15'),/확인 필요/);
});

test('USD form accepts two decimals, rejects excess precision and restores the saved currency', () => {
 const h=form();
 const button=text=>nodes(h.render()).find(n=>n.type==='Pressable'&&words(n).trim()===text);
 button('달러 (USD)').props.onPress();
 const amount=()=>nodes(h.render()).find(n=>n.props?.accessibilityLabel==='결제 금액');
 assert.equal(amount().props.keyboardType,'decimal-pad');
 amount().props.onChangeText('19.999');button('저장').props.onPress();
 assert.equal(h.saved(),undefined);
 amount().props.onChangeText('19.99');button('저장').props.onPress();
 assert.equal(h.saved().amountUsdCents,1999);assert.equal(h.saved().amountKrw,undefined);
 const restored=h.draftFrom({...h.saved(),id:'synthetic',lastUsedDate:null,createdAt:null,sourceText:null},'2026-11-17','personal');
 assert.equal(restored.currency,'USD');assert.equal(restored.amountText,'19.99');
});
