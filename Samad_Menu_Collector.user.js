// ==UserScript==
// @name         Samad Menu Collector
// @namespace    samad-menu-collector
// @version      4.6.0
// @description  دریافت منوی هفتگی سلف‌های سامانه سماد
// @match        https://samad.app/food/*
// @grant        none
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/ammontazerion/Samad-Menu-Collector/main/Samad_Menu_Collector.user.js
// @downloadURL  https://raw.githubusercontent.com/ammontazerion/Samad-Menu-Collector/main/Samad_Menu_Collector.user.js
// ==/UserScript==
(function () {
'use strict';
if (window.__samadCollectorInstalled) return;
window.__samadCollectorInstalled = true;
let cafeterias = [];
let selectedCafeterias = [];
let runCafeterias = [];
let isRunning = false;
let stopRequested = false;
let hasPausedWork = false;
let resumeCafeteriaIndex = 0;
let resumeDayIndex = 0;
let progressDone = 0;
let currentCafeteria = '';
let currentDay = -1;
let selectedWeekOffset = 0;
const animatedFoodKeys = new Map();
const animatedCafeteriaKeys = new Map();
let lastRenderedPercent = null;
let lastRenderedStatus = null;
let lastRenderedCurrentText = '';
let lastRenderedCompletedCafeterias = null;
let lastRenderedCollectedDays = null;
const weekdays = [
'شنبه', 'یک‌شنبه', 'دوشنبه',
'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'
];
const months = [
'فروردین', 'اردیبهشت', 'خرداد',
'تیر', 'مرداد', 'شهریور',
'مهر', 'آبان', 'آذر',
'دی', 'بهمن', 'اسفند'
];
const output = {
status: 'آماده دریافت منو',
week: {},
cafeterias: [],
errors: []
};
function toPersianDigits(value) {
return String(value ?? '')
.replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
.replace(/[٠-٩]/g, d => '۰۱۲۳۴۵۶۷۸۹'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]);
}
function escapeHTML(value) {
return toPersianDigits(value).replace(/[&<>"']/g, char => ({
'&': '&amp;',
'<': '&lt;',
'>': '&gt;',
'"': '&quot;',
"'": '&#039;'
})[char]);
}
function sleep(ms) {
return new Promise((resolve, reject) => {
const started = Date.now();
function tick() {
if (stopRequested) {
reject(new Error('عملیات به درخواست کاربر متوقف شد'));
return;
}
const remaining = ms - (Date.now() - started);
if (remaining <= 0) resolve();
else setTimeout(tick, Math.min(250, remaining));
}
tick();
});
}
function waitFor(fn, timeout = 30000) {
return new Promise((resolve, reject) => {
const started = Date.now();
const timer = setInterval(() => {
if (stopRequested) {
clearInterval(timer);
reject(new Error('عملیات به درخواست کاربر متوقف شد'));
return;
}
try {
const result = fn();
if (result) {
clearInterval(timer);
resolve(result);
} else if (Date.now() - started > timeout) {
clearInterval(timer);
reject(new Error('زمان انتظار برای بارگذاری صفحه تمام شد'));
}
} catch (error) {
clearInterval(timer);
reject(error);
}
}, 300);
});
}
function normalizeDigits(value) {
return String(value)
.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
function parseDate(value) {
const normalized = normalizeDigits(value);
const match = normalized.match(
/(\d{4})\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})/
);
if (!match) {
throw new Error('قالب تاریخ سامانه قابل تشخیص نیست: ' + value);
}
return {
year: Number(match[1]),
month: Number(match[2]),
day: Number(match[3])
};
}
function makeDayDates(startText, endText) {
const start = parseDate(startText);
const end = parseDate(endText);
const monthChanged =
start.year !== end.year || start.month !== end.month;
const firstMonthLength = monthChanged
? start.day + (7 - end.day)
: 31;
if (firstMonthLength < start.day || firstMonthLength > 31) {
throw new Error('بازه تاریخ هفتگی سامانه قابل محاسبه نیست');
}
const result = [];
for (let offset = 0; offset < 7; offset++) {
let year = start.year;
let month = start.month;
let day = start.day + offset;
if (day > firstMonthLength) {
day -= firstMonthLength;
month++;
if (month > 12) {
month = 1;
year++;
}
}
result.push({
numeric: `${year}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`,
readable: `${String(day).padStart(2, '0')} ${months[month - 1]} ${year}`
});
}
return result;
}
function getSelectedName() {
return document.querySelector('.flex-fill.text-start')
?.innerText.trim() || '';
}
function getWeekDates() {
return [...document.querySelectorAll('.date-text')]
.map(el => el.innerText.trim());
}
function getCardsSignature() {
return [...document.querySelectorAll('.program-reserve-item')]
.map(el => el.innerText.trim())
.join('|');
}
function getActiveDayIndex() {
const days = [...document.querySelectorAll('.week-day-item')];
return days.findIndex(el =>
el.className.includes('text-nurture')
);
}
function readFoods() {
return [...document.querySelectorAll('.program-reserve-item')]
.map(card => ({
meal: card.querySelector('.font-bold.text-sm')?.innerText.trim() || '',
name: card.querySelector('.item-name')?.innerText.trim() || '',
price: card.querySelector('.item-price')?.innerText.trim() || '',
details: card.querySelector('.more-detail')?.innerText.trim() || ''
}))
.filter(food => food.name || food.meal || food.price);
}
function getCompletedCafeterias() {
return output.cafeterias.filter(c => c.days.length === 7).length;
}
function getCollectedDays() {
return output.cafeterias.reduce(
(total, cafeteria) => total + cafeteria.days.length, 0
);
}
function getProgressPercent() {
const total = (runCafeterias.length || selectedCafeterias.length || cafeterias.length) * 7;
if (!total) return 0;
return Math.min(100, Math.round((progressDone / total) * 100));
}
function makeCopyText() {
const lines = [];
lines.push('منوی هفتگی سلف‌های سامانه سماد');
lines.push(
`بازه هفته: ${output.week.start || ''} تا ${output.week.end || ''}`
);
lines.push('');
for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
const dayData = output.cafeterias
.map(c => c.days?.[dayIndex])
.find(Boolean);
lines.push('━━━━━━━━━━━━━━━━━━');
lines.push(`${dayData?.day || weekdays[dayIndex]} - ${dayData?.date || ''}`);
lines.push('━━━━━━━━━━━━━━━━━━');
output.cafeterias.forEach((cafeteria, index) => {
const day = cafeteria.days?.[dayIndex];
lines.push('');
lines.push(`${index + 1}. ${cafeteria.cafeteria}`);
if (!day) {
lines.push('   هنوز دریافت نشده');
} else if (!day.foods.length) {
lines.push('   بدون غذا');
} else {
day.foods.forEach(food => {
lines.push(
`   • ${food.name} — ${food.price || 'قیمت ثبت نشده'}`
);
});
}
});
lines.push('');
}
if (output.errors.length) {
lines.push('خطاها');
output.errors.forEach(error => {
lines.push(
`${error.cafeteria || 'خطای کلی'}: ${error.error}`
);
});
}
return toPersianDigits(lines.join('\n'));
}
async function copyMenu(button) {
const text = makeCopyText();
try {
await navigator.clipboard.writeText(text);
} catch {
const textarea = document.createElement('textarea');
textarea.value = text;
textarea.style.position = 'fixed';
textarea.style.opacity = '0';
document.body.appendChild(textarea);
textarea.select();
const success = document.execCommand('copy');
textarea.remove();
if (!success) {
button.textContent = 'کپی ناموفق بود';
return;
}
}
button.textContent = 'کپی شد ✓';
setTimeout(() => {
if (button.isConnected) {
button.textContent = 'کپی کل منو';
}
}, 2500);
}
function addStyles() {
if (document.getElementById('samad-collector-styles')) return;
if (!document.getElementById('samad-vazirmatn-font')) {
const font = document.createElement('link');
font.id = 'samad-vazirmatn-font';
font.rel = 'stylesheet';
font.href =
'https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;500;600;700;800&display=swap';
document.head.appendChild(font);
}
const style = document.createElement('style');
style.id = 'samad-collector-styles';
style.textContent = `
#samad-menu-launcher {
position: fixed;
z-index: 999998;
bottom: 18px;
right: 18px;
border: 0;
border-radius: 30px;
padding: 13px 18px;
background: #198754;
color: white;
font: 700 14px Vazirmatn, sans-serif;
box-shadow: 0 3px 14px #0004;
cursor: pointer;
transition: transform .2s ease, box-shadow .2s ease;
}
#samad-menu-launcher:active {
transform: scale(.96);
}
#samad-main-panel {
direction: rtl;
font-family: Vazirmatn, sans-serif;
color: #172033;
background: #f8fafc;
border: 1px solid #dbe3ec;
border-radius: 16px;
box-shadow: 0 8px 35px #0003;
overflow-x: hidden;
overflow-y: auto;
max-height: 88vh;
}
#samad-main-panel * {
box-sizing: border-box;
}
.samad-header {
display: flex;
align-items: center;
justify-content: space-between;
gap: 12px;
padding: 14px 16px;
background: #166534;
color: white;
}
.samad-brand {
font-size: 16px;
font-weight: 800;
}
.samad-version {
margin-top: 2px;
font-size: 10px;
opacity: .8;
}
.samad-close {
border: 0;
border-radius: 8px;
background: #ffffff25;
color: white;
font-size: 23px;
width: 34px;
height: 34px;
cursor: pointer;
transition: transform .2s ease, background .2s ease;
}
.samad-close:active {
transform: scale(.9);
background: #ffffff45;
}
.samad-body {
padding: 13px;
}
/* سربرگ و کنترل‌ها در جریان عادی اسکرول قرار دارند */
.samad-controls {
width: calc(100% - 26px);
max-width: 100%;
min-width: 0;
margin: 0 auto 12px;
padding: 10px 0 12px;
border-bottom: 1px solid #e2e8f0;
}
.samad-header-wrap {
margin: 0 0 10px;
border-radius: 12px;
overflow: hidden;
}
.samad-status-card {
background: white;
border: 1px solid #e2e8f0;
border-radius: 12px;
padding: 12px;
margin: 0 0 8px;
}
.samad-actions {
display: flex;
gap: 8px;
margin: 8px 0 0;
}
.samad-status-top {
display: flex;
align-items: center;
gap: 7px;
font-weight: 700;
font-size: 13px;
}
.samad-status-dot {
width: 9px;
height: 9px;
border-radius: 50%;
background: #94a3b8;
transition: background .3s ease, box-shadow .3s ease;
}
.samad-status-dot.running {
background: #16a34a;
box-shadow: 0 0 0 4px #16a34a22;
animation: samadDotPulse 1.5s ease-in-out infinite;
}
@keyframes samadDotPulse {
0%, 100% { box-shadow: 0 0 0 3px #16a34a20; }
50% { box-shadow: 0 0 0 7px #16a34a12; }
}
.samad-status-text {
margin-top: 8px;
font-size: 12px;
line-height: 1.9;
}
.samad-current {
margin-top: 7px;
padding: 8px;
border-radius: 8px;
background: #f0fdf4;
color: #166534;
font-size: 12px;
line-height: 1.9;
}
.samad-stat {
background: white;
border: 1px solid #e2e8f0;
border-radius: 10px;
padding: 10px;
}
.samad-stat-label {
font-size: 10px;
color: #64748b;
}
.samad-stat-value {
margin-top: 5px;
font-size: 15px;
font-weight: 800;
}
.samad-progress-track {
height: 8px;
background: #e2e8f0;
border-radius: 20px;
overflow: hidden;
margin-top: 12px;
}
.samad-progress-fill {
height: 100%;
background: linear-gradient(90deg, #16a34a, #22c55e);
border-radius: 20px;
transition: width .75s cubic-bezier(.22, 1, .36, 1), background .35s;
position: relative;
overflow: hidden;
}
.samad-progress-info {
display: flex;
justify-content: space-between;
margin-top: 6px;
font-size: 11px;
color: #64748b;
}
.samad-progress-info b {
display: inline-block;
}
/* فقط خودِ مقدارِ تغییرکرده انیمیشن می‌گیرد، نه کارت یا کل صفحه */
.samad-element-change {
animation: samadElementChange .34s cubic-bezier(.16, 1, .3, 1) both;
}
@keyframes samadElementChange {
0% { opacity: .35; transform: translateY(4px) scale(.97); }
70% { opacity: 1; transform: translateY(-1px) scale(1.015); }
100% { opacity: 1; transform: translateY(0) scale(1); }
}
.samad-stats {
display: grid;
grid-template-columns: 1fr 1fr;
gap: 9px;
margin-bottom: 12px;
}
.samad-cafeteria-box,
.samad-week-box {
background: white;
border: 1px solid #e2e8f0;
border-radius: 11px;
padding: 11px;
margin-bottom: 12px;
}
.samad-week-label {
display: block;
font-size: 12px;
font-weight: 700;
margin-bottom: 9px;
}
.samad-week-select {
width: 100%;
padding: 10px;
border: 1px solid #cbd5e1;
border-radius: 8px;
background: white;
font: 12px Vazirmatn, sans-serif;
transition: border-color .2s, box-shadow .2s;
}
.samad-week-select:focus {
outline: none;
border-color: #16a34a;
box-shadow: 0 0 0 3px #16a34a18;
}
.samad-cafeteria-list {
display: grid;
grid-template-columns: 1fr 1fr;
gap: 7px;
max-height: 180px;
overflow: auto;
}
.samad-cafeteria-option {
display: flex;
align-items: center;
gap: 7px;
padding: 7px;
border: 1px solid #e2e8f0;
border-radius: 7px;
font-size: 11px;
transition: background .2s, border-color .2s, transform .2s;
}
.samad-cafeteria-option:active {
transform: scale(.98);
}
.samad-cafeteria-option input {
accent-color: #16a34a;
}
.samad-picker-actions {
display: flex;
gap: 7px;
margin-top: 9px;
}
.samad-picker-actions button {
flex: 1;
padding: 7px;
border: 1px solid #cbd5e1;
border-radius: 7px;
background: #f8fafc;
font: 11px Vazirmatn, sans-serif;
transition: background .2s, transform .2s;
}
.samad-picker-actions button:active {
transform: scale(.98);
}
.samad-picker-actions button:disabled {
opacity: .5;
}
.samad-day-section {
background: white;
border: 1px solid #e2e8f0;
border-radius: 11px;
overflow: hidden;
margin-bottom: 11px;
transition: border-color .3s, box-shadow .3s;
}
.samad-day-section.samad-day-active {
border-color: #86efac;
box-shadow: 0 0 0 2px #22c55e18;
}
.samad-day-title {
padding: 9px 11px;
background: #166534;
color: white;
font-size: 13px;
font-weight: 700;
transition: background .3s ease;
}
.samad-cafeteria {
padding: 10px;
border-bottom: 1px solid #edf2f7;
}
.samad-cafeteria:last-child {
border-bottom: 0;
}
.samad-cafeteria-name {
font-size: 12px;
font-weight: 800;
margin-bottom: 6px;
color: #166534;
}
/* انیمیشن ورود کارت سلف به روز */
.samad-cafeteria-enter {
animation: samadCafeteriaEnter .75s cubic-bezier(.16, 1, .3, 1) both;
will-change: opacity, transform, filter;
}
@keyframes samadCafeteriaEnter {
0% {
opacity: 0;
transform: translate3d(0, 18px, 0) scale(.97);
filter: blur(2px);
}
65% {
opacity: 1;
transform: translate3d(0, -2px, 0) scale(1.005);
filter: blur(0);
}
100% {
opacity: 1;
transform: translate3d(0, 0, 0) scale(1);
filter: blur(0);
}
}
.samad-cafeteria.samad-cafeteria-current {
background: #f0fdf4;
border-radius: 8px;
transition: background .35s ease;
}
.samad-food {
font-size: 11px;
line-height: 1.9;
padding: 3px 0;
}
/* انیمیشن ورود غذاهای تازه */
.samad-food-enter {
animation-name: samadFoodEnter;
animation-duration: .85s;
animation-timing-function: cubic-bezier(.16, 1, .3, 1);
animation-fill-mode: both;
animation-delay: calc(var(--samad-food-delay, 0ms) - var(--samad-food-elapsed, 0ms));
will-change: opacity, transform, filter;
}
@keyframes samadFoodEnter {
0% {
opacity: 0;
transform: translate3d(0, 20px, 0) scale(.96);
filter: blur(3px);
}
65% {
opacity: 1;
transform: translate3d(0, -2px, 0) scale(1.01);
filter: blur(0);
}
100% {
opacity: 1;
transform: translate3d(0, 0, 0) scale(1);
filter: blur(0);
}
}
.samad-price {
color: #64748b;
white-space: nowrap;
}
.samad-empty {
color: #94a3b8;
font-size: 11px;
}
.samad-error {
padding: 10px;
border: 1px solid #fecaca;
background: #fef2f2;
color: #991b1b;
border-radius: 9px;
font-size: 11px;
line-height: 1.9;
margin-bottom: 10px;
}
.samad-action {
flex: 1;
border: 0;
border-radius: 9px;
padding: 11px 8px;
color: white;
font: 700 12px Vazirmatn, sans-serif;
cursor: pointer;
}
.samad-start {
background: #15803d;
}
.samad-stop {
background: #dc2626;
}
.samad-controls .samad-action {
width: 100%;
min-height: 46px;
box-shadow: 0 3px 8px #00000012;
transition: transform .18s ease, box-shadow .18s ease, background .2s ease;
}
.samad-controls .samad-action:active {
transform: scale(.985);
box-shadow: 0 1px 3px #0002;
}
.samad-action:disabled {
opacity: .45;
cursor: not-allowed;
}
@media (prefers-reduced-motion: reduce) {
#samad-main-panel *, #samad-main-panel *::before, #samad-main-panel *::after {
animation-duration: .01ms !important;
animation-iteration-count: 1 !important;
transition-duration: .01ms !important;
}
}
`;
document.head.appendChild(style);
}
function showPanel() {
addStyles();
let panel = document.getElementById('samad-main-panel');
if (!panel) {
panel = document.createElement('div');
panel.id = 'samad-main-panel';
panel.style.cssText = `
display:none;
position:fixed;
z-index:999999;
top:10px;
left:10px;
right:10px;
max-height:88vh;
`;
document.body.appendChild(panel);
}
let launcher = document.getElementById('samad-menu-launcher');
if (!launcher) {
launcher = document.createElement('button');
launcher.id = 'samad-menu-launcher';
launcher.textContent = '☰  منوی سلف‌ها';
launcher.addEventListener('click', () => {
panel.style.display = 'block';
launcher.style.display = 'none';
});
document.body.appendChild(launcher);
}
const completedCafeterias = getCompletedCafeterias();
const collectedDays = getCollectedDays();
const totalDays = (runCafeterias.length || selectedCafeterias.length || cafeterias.length) * 7;
const percent = getProgressPercent();
const currentText = isRunning
? currentDay >= 0
? `سلف: ${escapeHTML(currentCafeteria)}<br>
روز: ${escapeHTML(weekdays[currentDay])}
(${toPersianDigits(currentDay + 1)} از ۷)`
: `سلف فعلی: ${escapeHTML(currentCafeteria || 'در حال آماده‌سازی')}`
: '';
const statusChanged = lastRenderedStatus !== null &&
output.status !== lastRenderedStatus;
const currentChanged = lastRenderedCurrentText !== null &&
currentText !== lastRenderedCurrentText;
const completedChanged = lastRenderedCompletedCafeterias !== null &&
completedCafeterias !== lastRenderedCompletedCafeterias;
const collectedDaysChanged = lastRenderedCollectedDays !== null &&
collectedDays !== lastRenderedCollectedDays;
const percentChanged = lastRenderedPercent !== null &&
percent !== lastRenderedPercent;
const previousPercent = lastRenderedPercent === null
? percent
: lastRenderedPercent;
let html = `
<div class="samad-controls">
<div class="samad-header-wrap">
<div class="samad-header">
<div>
<div class="samad-brand">Samad Menu Collector</div>
<div class="samad-version">VERSION 4.6.0</div>
</div>
<button class="samad-close" id="samad-close-panel">×</button>
</div>
</div>
<div class="samad-status-card">
<div class="samad-status-top">
<span class="samad-status-dot ${isRunning ? 'running' : ''}"></span>
وضعیت عملیات
</div>
<div class="samad-status-text ${statusChanged ? 'samad-element-change' : ''}">
${escapeHTML(output.status)}
</div>
${currentText ? `
<div class="samad-current ${currentChanged ? 'samad-element-change' : ''}">
${currentText}
</div>
` : ''}
<div class="samad-progress-track">
<div class="samad-progress-fill"
id="samad-progress-fill"
style="width:${previousPercent}%"></div>
</div>
<div class="samad-progress-info">
<span>پیشرفت دریافت منو</span>
<b class="${percentChanged ? 'samad-element-change' : ''}">${toPersianDigits(percent)}٪</b>
</div>
</div>
<div class="samad-actions">
${
isRunning
? `<button id="samad-stop" class="samad-action samad-stop">توقف عملیات</button>`
: `<button id="samad-start" class="samad-action samad-start">${hasPausedWork ? '▶ ادامه پردازش' : '▶ شروع دریافت منو'}</button>`
}
</div>
</div>
<div class="samad-body">
`;
html += `
<div class="samad-stats">
<div class="samad-stat">
<div class="samad-stat-label">سلف‌های تکمیل‌شده</div>
<div class="samad-stat-value ${completedChanged ? 'samad-element-change' : ''}">
${toPersianDigits(completedCafeterias)}
از ${toPersianDigits((runCafeterias.length || selectedCafeterias.length || cafeterias.length) || '—')}
</div>
</div>
<div class="samad-stat">
<div class="samad-stat-label">روزهای دریافت‌شده</div>
<div class="samad-stat-value ${collectedDaysChanged ? 'samad-element-change' : ''}">
${toPersianDigits(collectedDays)}
از ${toPersianDigits(totalDays || '—')}
</div>
</div>
</div>
`;
html += `
<div class="samad-cafeteria-box">
<label class="samad-week-label">انتخاب سلف‌ها برای پردازش</label>
${
cafeterias.length
? `
<div class="samad-cafeteria-list">
${cafeterias.map((name, index) => `
<label class="samad-cafeteria-option">
<input type="checkbox"
class="samad-cafeteria-check"
data-index="${index}"
${selectedCafeterias.includes(name) ? 'checked' : ''}
${(isRunning || hasPausedWork) ? 'disabled' : ''}>
<span>${escapeHTML(name)}</span>
</label>
`).join('')}
</div>
<div class="samad-picker-actions">
<button type="button" id="samad-select-all" ${(isRunning || hasPausedWork) ? 'disabled' : ''}>انتخاب همه</button>
<button type="button" id="samad-select-none" ${(isRunning || hasPausedWork) ? 'disabled' : ''}>لغو انتخاب همه</button>
</div>
`
: `<div class="samad-empty">در حال شناسایی سلف‌ها...</div>`
}
</div>
`;
html += `
<div class="samad-week-box">
<label class="samad-week-label">هفته موردنظر</label>
<select id="samad-week-select" class="samad-week-select"
${(isRunning || hasPausedWork) ? 'disabled' : ''}>
${Array.from({ length: 13 }, (_, index) => `
<option value="${index}" ${selectedWeekOffset === index ? 'selected' : ''}>
${index === 0 ? 'هفته جاری' : `${toPersianDigits(index)} هفته بعد`}
</option>
`).join('')}
</select>
</div>
`;
for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
const dayData = output.cafeterias
.map(c => c.days?.[dayIndex])
.find(Boolean);
html += `
<section class="samad-day-section ${isRunning && currentDay === dayIndex ? 'samad-day-active' : ''}">
<div class="samad-day-title">
${weekdays[dayIndex]}
<span style="font-size:11px;font-weight:400">
${dayData ? ` - ${escapeHTML(dayData.date)}` : ''}
</span>
</div>
`;
output.cafeterias.forEach((cafeteria, index) => {
const day = cafeteria.days?.[dayIndex];
const cafeteriaKey = `${cafeteria.cafeteria}|${dayIndex}`;
let cafeteriaAnimationStartedAt = animatedCafeteriaKeys.get(cafeteriaKey);
if (day && cafeteriaAnimationStartedAt === undefined) {
cafeteriaAnimationStartedAt = performance.now();
animatedCafeteriaKeys.set(cafeteriaKey, cafeteriaAnimationStartedAt);
}
const cafeteriaAnimationElapsed = cafeteriaAnimationStartedAt === undefined
? 0
: performance.now() - cafeteriaAnimationStartedAt;
const shouldAnimateCafeteria = Boolean(
day && cafeteriaAnimationElapsed < 750
);
html += `
<div class="samad-cafeteria ${shouldAnimateCafeteria ? 'samad-cafeteria-enter' : ''} ${isRunning && currentDay === dayIndex && currentCafeteria === cafeteria.cafeteria ? 'samad-cafeteria-current' : ''}"
${shouldAnimateCafeteria ? `style="animation-delay:-${Math.max(0, cafeteriaAnimationElapsed)}ms"` : ''}>
<div class="samad-cafeteria-name">
${toPersianDigits(index + 1)}.
${escapeHTML(cafeteria.cafeteria)}
</div>
`;
if (!day) {
html += `<div class="samad-empty">هنوز دریافت نشده</div>`;
} else if (!day.foods.length) {
html += `<div class="samad-empty">بدون غذا</div>`;
} else {
day.foods.forEach((food, foodIndex) => {
const foodKey = `${cafeteria.cafeteria}|${dayIndex}|${foodIndex}|${food.name}`;
let animationStartedAt = animatedFoodKeys.get(foodKey);
if (animationStartedAt === undefined) {
animationStartedAt = performance.now();
animatedFoodKeys.set(foodKey, animationStartedAt);
}
const animationElapsed = performance.now() - animationStartedAt;
const animationDelay = Math.min(foodIndex * 90, 720);
const shouldAnimate = animationElapsed < (850 + animationDelay);
html += `
<div class="samad-food ${shouldAnimate ? 'samad-food-enter' : ''}"
style="--samad-food-delay:${animationDelay}ms;--samad-food-elapsed:${Math.max(0, animationElapsed)}ms">
• ${escapeHTML(food.name)}
<span class="samad-price">
— ${escapeHTML(food.price || 'قیمت ثبت نشده')}
</span>
</div>
`;
});
}
html += `</div>`;
});
html += `</section>`;
}
if (output.errors.length) {
html += `
<div class="samad-error">
<b>⚠ خطاهای ثبت‌شده</b>
${output.errors.map(error => `
<div>
${escapeHTML(error.cafeteria || 'خطای کلی')}:
${escapeHTML(error.error)}
</div>
`).join('')}
</div>
`;
}
html += `
<div style="text-align:center;color:#94a3b8;font-size:10px;margin-top:13px">
Samad Menu Collector · ۴.۶.۰
</div>
</div>
`;
const previousScrollTop = panel.scrollTop;
panel.innerHTML = html;
panel.scrollTop = previousScrollTop;
requestAnimationFrame(() => {
if (!panel.isConnected) return;
panel.scrollTop = previousScrollTop;
const progressFill = panel.querySelector('#samad-progress-fill');
if (progressFill) {
progressFill.style.width = `${percent}%`;
}
});
lastRenderedPercent = percent;
lastRenderedStatus = output.status;
lastRenderedCurrentText = currentText;
lastRenderedCompletedCafeterias = completedCafeterias;
lastRenderedCollectedDays = collectedDays;
panel.querySelector('#samad-close-panel')?.addEventListener('click', () => {
panel.style.display = 'none';
launcher.style.display = 'block';
});
panel.querySelector('#samad-week-select')?.addEventListener('change', event => {
selectedWeekOffset = Number(event.target.value);
});
panel.querySelectorAll('.samad-cafeteria-check').forEach(check => {
check.addEventListener('change', event => {
const name = cafeterias[Number(event.currentTarget.dataset.index)];
if (!name) return;
if (event.currentTarget.checked) {
if (!selectedCafeterias.includes(name)) selectedCafeterias.push(name);
} else {
selectedCafeterias = selectedCafeterias.filter(item => item !== name);
}
showPanel();
});
});
panel.querySelector('#samad-select-all')?.addEventListener('click', () => {
selectedCafeterias = [...cafeterias];
showPanel();
});
panel.querySelector('#samad-select-none')?.addEventListener('click', () => {
selectedCafeterias = [];
showPanel();
});
panel.querySelector('#samad-start')?.addEventListener('click', startRun);
panel.querySelector('#samad-stop')?.addEventListener('click', () => {
stopRequested = true;
output.status = 'در حال توقف عملیات...';
showPanel();
});
}
function readCafeteriaNames() {
const elements = [...document.querySelectorAll('.self-list-item')];
const names = elements
.filter(el => el.getClientRects().length > 0)
.map(el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
.filter(Boolean);
return [...new Set(names)];
}
async function discoverCafeterias() {
let lastNames = [];
let stableCount = 0;
const names = await waitFor(() => {
const found = readCafeteriaNames();
if (!found.length) {
lastNames = [];
stableCount = 0;
return null;
}
if (found.join('|') === lastNames.join('|')) {
stableCount++;
} else {
lastNames = found;
stableCount = 0;
}
return stableCount >= 2 ? found : null;
}, 60000);
return [...new Set(names)];
}
async function openFirstCafeteria(names) {
await waitFor(() => document.querySelector('.self-list-item'));
const first = [...document.querySelectorAll('.self-list-item')]
.find(el => el.innerText.trim() === names[0]);
if (!first) {
throw new Error('اولین سلف از فهرست پیدا نشد');
}
try {
sessionStorage.setItem('samadCollectorContinue', '1');
sessionStorage.setItem('samadCollectorCafeterias', JSON.stringify(cafeterias));
sessionStorage.setItem('samadCollectorSelected', JSON.stringify(names));
sessionStorage.setItem('samadCollectorWeekOffset', String(selectedWeekOffset));
} catch {}
first.click();
await waitFor(() => document.querySelector('.date-selector-bar'));
try {
sessionStorage.removeItem('samadCollectorContinue');
} catch {}
await sleep(14000);
}
function sameWeekDates(a, b) {
return Array.isArray(a) && Array.isArray(b) &&
a.length >= 2 && b.length >= 2 &&
String(a[0]).trim() === String(b[0]).trim() &&
String(a[1]).trim() === String(b[1]).trim();
}
async function waitForStableWeek() {
let previous = null;
let stableCount = 0;
for (let i = 0; i < 30; i++) {
const current = getWeekDates();
if (current.length >= 2) {
if (previous && sameWeekDates(current, previous)) {
stableCount++;
} else {
stableCount = 0;
}
previous = current;
if (stableCount >= 3) return current;
}
await sleep(400);
}
const finalDates = getWeekDates();
if (finalDates.length < 2) {
throw new Error('تاریخ‌های هفته پس از بارگذاری پیدا نشدند');
}
return finalDates;
}
async function clickNextWeekAndWait() {
const bar = await waitFor(() =>
document.querySelector('.date-selector-bar')
);
const before = getWeekDates();
if (before.length < 2) {
throw new Error('تاریخ شروع و پایان هفته پیدا نشد');
}
const nextButton = bar.lastElementChild;
if (!nextButton) {
throw new Error('دکمه هفته بعد پیدا نشد');
}
nextButton.click();
await waitFor(() => {
const current = getWeekDates();
return current.length >= 2 && !sameWeekDates(current, before);
}, 15000);
return await waitForStableWeek();
}
async function goToSelectedWeek(offset) {
let dates = await waitForStableWeek();
if (dates.length < 2) {
throw new Error('تاریخ شروع و پایان هفته پیدا نشد');
}
for (let i = 0; i < offset; i++) {
if (stopRequested) {
throw new Error('عملیات متوقف شد');
}
output.status =
`در حال انتخاب هفته ${toPersianDigits(i + 1)} از ${toPersianDigits(offset)}`;
showPanel();
dates = await clickNextWeekAndWait();
}
return dates;
}
async function goToTargetWeek(targetStart, targetEnd) {
const target = [String(targetStart).trim(), String(targetEnd).trim()];
let dates = await waitForStableWeek();
if (sameWeekDates(dates, target)) return dates;
for (let i = 0; i < 13; i++) {
if (stopRequested) {
throw new Error('عملیات متوقف شد');
}
output.status =
`در حال رساندن سلف به هفته انتخاب‌شده؛ تلاش ${toPersianDigits(i + 1)} از ۱۳`;
showPanel();
dates = await clickNextWeekAndWait();
if (sameWeekDates(dates, target)) {
return dates;
}
}
throw new Error(
`پس از ۱۳ بار رفتن به هفته بعد، به هفته هدف نرسیدیم. انتظار: ${target[0]} تا ${target[1]}؛ دریافت‌شده: ${dates[0]} تا ${dates[1]}`
);
}
async function selectCafeteria(name) {
if (getSelectedName() !== name) {
const selector = await waitFor(() =>
document.querySelector('.flex-fill.text-start')
);
selector.parentElement.click();
const target = await waitFor(() =>
[...document.querySelectorAll('.self-list-item')]
.find(el => el.innerText.trim() === name)
);
target.click();
await waitFor(() => getSelectedName() === name);
await waitFor(() => document.querySelector('.date-selector-bar'));
}
output.status = `در حال بارگذاری منوی سلف ${name}`;
showPanel();
await sleep(14000);
}
async function ensureSelectedWeek() {
let currentDates = await waitForStableWeek();
if (!output.week.start || !output.week.end) {
output.status = 'در حال انتخاب هفته موردنظر';
showPanel();
const targetDates = await goToSelectedWeek(selectedWeekOffset);
output.week = {
start: String(targetDates[0]).trim(),
end: String(targetDates[1]).trim()
};
showPanel();
return makeDayDates(output.week.start, output.week.end);
}
if (!sameWeekDates(currentDates, [output.week.start, output.week.end])) {
output.status = 'هفته این سلف با هفته انتخاب‌شده متفاوت است؛ در حال اصلاح';
showPanel();
currentDates = await goToTargetWeek(
output.week.start,
output.week.end
);
}
if (!sameWeekDates(currentDates, [output.week.start, output.week.end])) {
throw new Error(
`هفته انتخاب‌شده برای این سلف مطابقت ندارد. انتظار: ${output.week.start} تا ${output.week.end}؛ دریافت‌شده: ${currentDates[0]} تا ${currentDates[1]}`
);
}
return makeDayDates(output.week.start, output.week.end);
}
async function settleMenu() {
await sleep(2000);
let previous = null;
let stableCount = 0;
for (let i = 0; i < 25; i++) {
const current = getCardsSignature();
if (current === previous) stableCount++;
else stableCount = 0;
if (stableCount >= 3) break;
previous = current;
await sleep(400);
}
}
async function collectCafeteria(name, dayDates, cafeteriaIndex, result, startDay = 0) {
const dayElements = [...document.querySelectorAll('.week-day-item')];
if (dayElements.length !== 7) {
throw new Error('تعداد روزهای هفته برابر ۷ نیست');
}
for (let i = startDay; i < 7; i++) {
if (result.days[i]) continue;
resumeCafeteriaIndex = cafeteriaIndex;
resumeDayIndex = i;
currentCafeteria = name;
currentDay = i;
output.status =
`در حال دریافت منوی ${weekdays[i]} از سلف ${name}`;
showPanel();
const currentDays = [...document.querySelectorAll('.week-day-item')];
if (i !== getActiveDayIndex()) {
if (!currentDays[i]) {
throw new Error(`روز شماره ${i + 1} پیدا نشد`);
}
currentDays[i].click();
await waitFor(() => getActiveDayIndex() === i);
await settleMenu();
} else {
await settleMenu();
}
result.days[i] = {
day: weekdays[i],
date: dayDates[i].readable,
foods: readFoods()
};
progressDone++;
resumeDayIndex = i + 1;
output.status =
`منوی ${weekdays[i]} از سلف ${name} دریافت شد`;
showPanel();
}
resumeCafeteriaIndex = cafeteriaIndex + 1;
resumeDayIndex = 0;
}
async function run(isResume = false) {
if (isRunning) return;
if (!isResume) {
if (!selectedCafeterias.length) {
output.status = 'حداقل یک سلف را برای پردازش انتخاب کنید';
showPanel();
return;
}
runCafeterias = [...selectedCafeterias];
resumeCafeteriaIndex = 0;
resumeDayIndex = 0;
progressDone = 0;
currentCafeteria = '';
currentDay = -1;
output.status = 'در حال آماده‌سازی';
output.week = {};
output.cafeterias = [];
output.errors = [];
hasPausedWork = false;
animatedFoodKeys.clear();
animatedCafeteriaKeys.clear();
lastRenderedPercent = null;
lastRenderedStatus = null;
lastRenderedCurrentText = '';
lastRenderedCompletedCafeterias = null;
lastRenderedCollectedDays = null;
} else {
progressDone = getCollectedDays();
}
isRunning = true;
stopRequested = false;
showPanel();
const panel = document.getElementById('samad-main-panel');
const launcher = document.getElementById('samad-menu-launcher');
if (panel) panel.style.display = 'block';
if (launcher) launcher.style.display = 'none';
try {
await sleep(500);
try {
const saved = sessionStorage.getItem('samadCollectorCafeterias');
if (saved) cafeterias = JSON.parse(saved);
const savedSelected = sessionStorage.getItem('samadCollectorSelected');
if (savedSelected) selectedCafeterias = JSON.parse(savedSelected);
const savedOffset = sessionStorage.getItem('samadCollectorWeekOffset');
if (savedOffset !== null) selectedWeekOffset = Number(savedOffset);
} catch {}
if (!cafeterias.length) {
output.status = 'در حال شناسایی سلف‌های حساب شما';
showPanel();
cafeterias = await discoverCafeterias();
if (!selectedCafeterias.length) {
selectedCafeterias = [...cafeterias];
}
}
if (!cafeterias.length) {
throw new Error('هیچ سلف قابل انتخابی در حساب شما پیدا نشد');
}
if (!runCafeterias.length) {
runCafeterias = [...selectedCafeterias];
}
if (location.pathname.includes('/food/selfs')) {
output.status =
`${toPersianDigits(runCafeterias.length)} سلف انتخاب شد؛ در حال ورود به منو`;
showPanel();
await openFirstCafeteria(runCafeterias);
}
await waitFor(() => document.querySelector('.date-selector-bar'));
let dayDates;
for (let i = resumeCafeteriaIndex; i < runCafeterias.length; i++) {
if (stopRequested) {
throw new Error('عملیات به درخواست کاربر متوقف شد');
}
const name = runCafeterias[i];
currentCafeteria = name;
currentDay = -1;
output.status =
`در حال آماده‌سازی سلف ${toPersianDigits(i + 1)} از ${toPersianDigits(runCafeterias.length)}`;
showPanel();
try {
await selectCafeteria(name);
dayDates = await ensureSelectedWeek();
await settleMenu();
let data = output.cafeterias.find(c => c.cafeteria === name);
if (!data) {
data = { cafeteria: name, days: [] };
output.cafeterias.push(data);
}
const firstDay =
i === resumeCafeteriaIndex ? resumeDayIndex : 0;
await collectCafeteria(
name,
dayDates,
i,
data,
firstDay
);
} catch (error) {
if (stopRequested) throw error;
output.errors.push({
cafeteria: name,
error: error.message || String(error)
});
resumeCafeteriaIndex = i + 1;
resumeDayIndex = 0;
}
showPanel();
}
hasPausedWork = false;
resumeCafeteriaIndex = runCafeterias.length;
resumeDayIndex = 0;
output.status =
'دریافت منوی تمام سلف‌های انتخاب‌شده با موفقیت به پایان رسید';
currentDay = -1;
} catch (error) {
if (stopRequested) {
hasPausedWork = true;
output.status =
'پردازش متوقف شد؛ برای ادامه دکمه ادامه پردازش را بزنید';
} else {
output.status = 'خطا در اجرای عملیات';
if (!output.errors.some(e =>
e.error === (error.message || String(error))
)) {
output.errors.push({
error: error.message || String(error)
});
}
}
} finally {
isRunning = false;
stopRequested = false;
currentDay = -1;
currentCafeteria = '';
try {
sessionStorage.removeItem('samadCollectorContinue');
sessionStorage.removeItem('samadCollectorCafeterias');
sessionStorage.removeItem('samadCollectorSelected');
sessionStorage.removeItem('samadCollectorWeekOffset');
} catch {}
window.__samadWeeklyResult = output;
console.log('Samad Menu Collector:', output);
showPanel();
}
}
function startRun() {
if (!isRunning) run(hasPausedWork);
}
showPanel();
(async () => {
try {
if (location.pathname.includes('/food/selfs')) {
output.status = 'در حال بارگذاری فهرست سلف‌ها...';
showPanel();
}
const found = await discoverCafeterias();
cafeterias = found;
if (!selectedCafeterias.length) {
selectedCafeterias = [...found];
} else {
selectedCafeterias = selectedCafeterias.filter(name => found.includes(name));
}
output.status = `${toPersianDigits(found.length)} سلف شناسایی شد`;
showPanel();
} catch (error) {
output.status = 'فهرست سلف‌ها بارگذاری نشد؛ صفحه را Refresh کنید';
showPanel();
console.warn('Samad Menu Collector - cafeteria discovery:', error);
}
})();
let shouldContinue = false;
try {
shouldContinue =
sessionStorage.getItem('samadCollectorContinue') === '1' &&
!location.pathname.includes('/food/selfs');
const savedOffset =
sessionStorage.getItem('samadCollectorWeekOffset');
if (savedOffset !== null) {
selectedWeekOffset = Number(savedOffset);
}
const savedCafeterias =
sessionStorage.getItem('samadCollectorCafeterias');
if (savedCafeterias) {
cafeterias = JSON.parse(savedCafeterias);
}
const savedSelected =
sessionStorage.getItem('samadCollectorSelected');
if (savedSelected) {
selectedCafeterias = JSON.parse(savedSelected);
runCafeterias = [...selectedCafeterias];
}
} catch {}
if (shouldContinue) {
try {
sessionStorage.removeItem('samadCollectorContinue');
} catch {}
setTimeout(startRun, 700);
}
})();
