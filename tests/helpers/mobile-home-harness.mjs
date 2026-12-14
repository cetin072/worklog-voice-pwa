import { nativeComponentHarness } from './native-component-harness.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../mobile/package.json', import.meta.url));
const ts = require('typescript');
const source = readFileSync(new URL('../../mobile/app/index.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('home.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ['HomeTaskRow', 'seoulTodayKey', 'formatJournalDate', 'taskNote', 'formatSchedule', 'NoteRow', 'formatNoteJournalDate', 'ScheduleRows'];
const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name.text)).map(node => node.getText(ast)).join('\n');
const start = source.indexOf("{screen === 'home' ? <>") + "{screen === 'home' ? ".length;
const end = source.indexOf("\n    {screen === 'journal'", start);
const home = source.slice(start, end).trim().replace(/ : null\}$/, '');
let photoAction;
function findPhoto(node) { if (ts.isJsxAttribute(node) && node.name.getText(ast) === 'renderPhotoAction') photoAction = node.initializer.expression.getText(ast); ts.forEachChild(node, findPhoto); }
findPhoto(ast);
if (!photoAction) throw Error('Home Photo action is missing');
const networkConstant = ast.statements.filter(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === 'NETWORK_CONNECTION_MESSAGE')).map(node => node.getText(ast)).join('\n');
const snackStart = source.indexOf("\n  {(screen === 'home' || screen === 'work') && (");
if (snackStart < 0) throw Error('Home and Work feedback is missing');
const snack = source.slice(snackStart, source.indexOf('\n  {showQuickVoice ?', snackStart)).trim();
const reviewHandler = source.slice(source.indexOf('  async function acknowledgeTaskReview('), source.indexOf('  async function undoPostponedTask('));
const compiled = ts.transpileModule([
  networkConstant,
  declarations,
  reviewHandler,
  'function renderHome() { return (<>' + snack + '{' + home + '}</>); }',
  'return { renderHome, acknowledgeTaskReview, renderPhoto: ' + photoAction + ' };',
].join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText;
export function homeHarness(context) {
 const states = []; let cursor = 0; let back; let cleanup;
 const node = (type, props, ...children) => ({ type, props: { ...props, children } });
 const base = { React: { createElement: node, Fragment: 'Fragment' }, View: 'View', Text: 'Text', Pressable: 'Pressable', Button: 'Button', ActivityIndicator: 'ActivityIndicator',
  useState(initial) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
  useEffect(fn) { cleanup?.(); cleanup = fn(); }, BackHandler: { addEventListener(_name, fn) { back = fn; return { remove() { back = null; } }; } },
  LineIcon: 'LineIcon', homeColors: { surface: 'white', text: 'navy', muted: 'gray', accent: 'blue', line: 'gray' },
  Alert: { alert(_title, _description, actions) { base.taskActions = actions; } },
  useReminderStatus: () => '알림 확인 필요', messageTone: 'info', agendaTop: {current:0}, agendaOffset: {current:0}, taskTop: {current:0}, calendarTodayRevision: 0,
  clearMessage() {}, setSavedReminder() {}, focusHomeTasks(key) { base.setTaskFilter(key); }, focusTodayAgenda() {}, openPersonalCalendar() {}, setMeetingReturn() {},
  PersonalBriefingPanel: () => null, homeJump: {current:null},
  styles: new Proxy({}, { get: (_o, key) => key }), sectionToneStyles: {},
  themedStyles: {}, useThemeStyles: () => base.styles,
  CompactReminderLabel: props => node('Pressable', { onPress: props.onPress, accessibilityLabel: `${props.title} 알림 확인 필요` }, '알림 확인 필요'),
  ScheduleReminderLabel: props => node('Text', {}, '알림 확인 필요'), MeetingRecordingBanner: () => null,
  CalendarExportPreview: () => null, CaptureImportButton: props => node('CaptureImportButton', props),
  screen: 'home', session: {user:{id:'synthetic'}}, homeCalendarRevision: 0, homeScheduleCount: 0, taskFiltersExpanded: false, setTaskFiltersExpanded() {}, personalCalendarDate: undefined, setPersonalCalendarDate() {}, HomeCalendar: props => node('HomeCalendar', props), lastDirectSave: null, briefingInfo: { heading: '오늘의 브리핑', warnings: [] }, briefingBusy: false, briefingError: '', notificationScheduleId: null,
  briefingNow: 0, reminderTarget: null, savedReminder: null, upcomingExpanded: false, expandedBuckets: {}, taskBusyId: null, noteBusyId: null, notes: [], visibleNotes: [], extraNotes: 0,
  activeFilter: 'today', reviewTasks: [], reminderBusyId: null, setTaskReturn() {}, undoTask: null, undoPostpone: null, undoAttention: null, undoNote: null, message: '', overview: {},
  briefingBuckets: [{ key: 'today', label: '오늘', tone: 'warning' }, { key: 'overdue', label: '기한 지남', tone: 'danger' }, { key: 'upcoming', label: '다가오는 업무', tone: 'info' }, { key: 'undated', label: '기한 없는 업무', tone: 'neutral' }],
  refreshBriefing() {}, setScreen() {}, setReminderTarget() {}, setSelectedTask() {}, openTaskEditor() {}, confirmDeleteRecord() {}, completeTaskInline() {}, acknowledgeNote() {},
  setManagementReturn(){},
  recurring:{works:[],error:'',busy:false,reload(){}}, repeatUndo:null, repeatRow:()=>undefined, openRepeat(){}, completeHomeTask(task, onError){ return base.completeTaskInline(task, onError); },
  client: null, androidTouchSmoke: false, busy: false, WorkFolders: props => node('WorkFolders', props), config: null, quickVoiceNavigation: {current:false}, warnPendingVoice() {}, setPersonalCalendarOpen() {},
  ...context,
 };
 base.todayKey = base.briefing?.today || '2026-12-10';
 base.briefingState = base.briefing ? 'ready' : base.briefingError ? 'error' : 'loading';
 base.allSchedules = [...(base.briefing?.schedules?.today || []), ...(base.briefing?.schedules?.upcoming || [])];
 base.setHomeScheduleCount = () => {};
 base.setTaskFilter = key => { base.activeFilter = key; };
 base.setUpcomingExpanded = update => { base.upcomingExpanded = update(base.upcomingExpanded); };
 base.setExpandedBuckets = update => { base.expandedBuckets = update(base.expandedBuckets); };
 const panel=nativeComponentHarness('mobile/src/features/home/home-overview-panel.tsx','HomeOverviewPanel',{
  '@/src/ui/line-icon':{LineIcon:'LineIcon'}, '@/src/ui/theme':{homeControl:48},
 });
 base.HomeOverviewPanel=context?.HomeOverviewPanel ?? (props=>panel.render(props));
 const complete=nativeComponentHarness('mobile/src/ui/record-complete-button.tsx','RecordCompleteButton',{'./record-row-styles':{recordRowStyles:{complete:'inlineComplete',completeText:'inlineCompleteText'}}});
 base.RecordCompleteButton=props=>complete.render(props);
 base.setWorkDestination=()=>{};
 const api = new Function('scope', `with(scope) { ${compiled} }`)(base);
 function expand(value) {
  if (Array.isArray(value)) return value.flatMap(expand);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.type === 'function') return expand(value.type(value.props));
  return { ...value, props: { ...value.props, children: expand(value.props.children) } };
 }
 return { element: () => api.renderHome(), context: base, acknowledgeTaskReview: api.acknowledgeTaskReview, photo(disabled = false) { return expand(api.renderPhoto(disabled)); }, render() { cursor = 0; return expand(api.renderHome()); }, back() { return back?.(); } };
}
export function nodes(tree) { return Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props?.children)] : []; }
export function words(tree) { return Array.isArray(tree) ? tree.map(words).join(' ') : tree && typeof tree === 'object' ? words(tree.props?.children) : String(tree ?? ''); }
