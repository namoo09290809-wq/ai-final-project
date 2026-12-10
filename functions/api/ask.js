// 이 파일은 안 고쳐도 됩니다. 고칠 곳은 functions/_config.js 입니다.
//
// 하는 일: AI 비서실 3명이 차례로 일합니다. (모두 Cloudflare Workers AI 무료 모델)
//   1. 비서실장 — 멈춤에 해당하면 하나만 되묻고 멈춘다. (_config.js 멈춤)
//   2. 정리 담당(1호) — 기준 세 줄에 맞춰 판단과 체크리스트를 쓴다. (_config.js 기준)
//   3. 검토 담당(2호) — 고치지 않고 통과/보류와 이유만 낸다. (_config.js 검사기준)
//      보류면 정리 담당이 이유를 보고 한 번만 다시 쓰고, 검토가 다시 본다.
//
// 저장하지 않습니다. 사용자가 보낸 글을 로그에 남기지 않습니다.
// 이 줄을 지우려면 AGENTS.md 의 금지 항목도 같이 고치세요.

import { 대상, 하는일, 기준, 멈춤, 검사기준, 모델 } from "../_config.js";

const 공고최대 = 8000; // 글자. 모델이 한 번에 읽을 수 있는 양을 넘지 않게 자른다.

const 회사소개 = `[이 회사가 돕는 사람]
${대상.trim()}

[이 회사가 하는 일]
${하는일.trim()}`;

const 줄목록 = (arr) => arr.map((c, i) => `${i + 1}. ${c}`).join("\n");

// ── 무엇이 오든 사람이 읽을 문자열 하나로 만든다.
function 글로(x) {
  if (x === null || x === undefined) return "";
  if (typeof x === "string") return x;
  if (typeof x === "number" || typeof x === "boolean") return String(x);
  if (Array.isArray(x)) return x.map(글로).filter(Boolean).join("\n");
  if (typeof x === "object") {
    for (const k of ["text", "response", "output_text", "content", "message"]) {
      const v = x[k];
      if (typeof v === "string" && v.trim()) return v;
      if (v && typeof v === "object") { const t = 글로(v); if (t) return t; }
    }
    try { return JSON.stringify(x); } catch { return ""; }
  }
  return "";
}

function 객체로(x) {
  if (x && typeof x === "object" && !Array.isArray(x)) return x;
  if (typeof x === "string") {
    const s = x.indexOf("{"), e = x.lastIndexOf("}");
    if (s !== -1 && e > s) { try { return JSON.parse(x.slice(s, e + 1)); } catch { return null; } }
  }
  return null;
}

// ── AI 한 번 부르기. 스키마를 주면 먼저 스키마로, 실패하면 평범하게 한 번 더.
async function 부르기(env, 지시문, 사용자글, { 스키마 = null, 최대 = 700 } = {}) {
  const messages = [{ role: "system", content: 지시문 }, { role: "user", content: 사용자글 }];
  let r;
  if (스키마) {
    try {
      r = await env.AI.run(모델, { messages, max_tokens: 최대, response_format: { type: "json_schema", json_schema: 스키마 } });
    } catch { r = null; }
  }
  if (!r) r = await env.AI.run(모델, { messages, max_tokens: 최대 }); // 여기서도 실패하면 바깥에서 잡는다.
  return (r && r.response !== undefined) ? r.response : r;
}

// ── 1. 비서실장: 공고를 확인하고, 멈출지 말지
//    무료 모델은 "멈출까?"를 판단시키면 거의 멈추지 않는다 (12-10 시험).
//    그래서 비서실장 AI 에게는 사실 확인만 시키고, 멈춤은 그 답으로 정한다.
const 비서실장지시 = `당신은 아래 회사의 비서실장입니다. 직접 실무는 하지 않습니다. 사실 확인만 합니다.
${회사소개}

[멈추는 지점 — 참고]
${멈춤.trim()}

사용자가 보낸 글을 보고 아래를 채웁니다.
- is_notice: [공모전 공고] 칸의 글이 공모전·대회·해커톤 공고문(주제, 자격, 일정 등이 적힌 글)이면 true. 질문·잡담·추천 요청이면 false.
- deadline: 공고에 적힌 접수(제출) 마감 날짜를 YYYY-MM-DD 로. 연도가 없으면 오늘 날짜 기준으로 가장 가까운 미래 연도. 공고에 마감 날짜가 없으면 빈 문자열.
- track_unclear: 공고에 부문(트랙)이 둘 이상이고, 부문마다 참가 자격이나 마감이 서로 다르게 적혀 있는데 [내 상황]에 어느 부문인지 없으면 true. 부문은 여러 개여도 자격·마감이 모두 같으면 false. 그 밖에는 false.
공고에 적힌 것만 봅니다. 추측하지 않습니다.`;

const 비서실장스키마 = {
  type: "object",
  properties: {
    is_notice: { type: "boolean" },
    deadline: { type: "string" },
    track_unclear: { type: "boolean" },
  },
  required: ["is_notice", "deadline", "track_unclear"],
};

// 멈춤 판정. 되물을 질문 한 문장을 돌려주거나, 멈추지 않으면 "".
function 멈춤판정(확인, 상황) {
  if (!확인 || 확인.is_notice === false)
    return "공모전 공고 글을 붙여넣어 주세요! 공모전 추천은 못 하고, 받은 공고를 판단해 드려요.";
  if (!상황)
    return "몇 학년이고, 혼자 나가세요 아니면 팀으로 나가세요? '내 상황' 칸에 적어 주세요.";
  if (!/학년|학생|대학|휴학|졸업|고등|재학/.test(상황))
    return "몇 학년(재학·휴학)인지 '내 상황' 칸에 적어 주실래요?";
  if (!/혼자|개인|팀|명|단독/.test(상황))
    return "혼자 나가세요, 팀으로 나가세요? 팀이면 본인 포함 몇 명인지 '내 상황' 칸에 적어 주세요.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(확인.deadline || "")))
    return "공고에서 마감일(접수 기간)이 안 보여요. 그 부분까지 같이 붙여넣어 주실래요?";
  if (확인.track_unclear === true)
    return "공고에 부문이 여러 개예요. 어느 부문으로 나가실지 '내 상황' 칸에 적어 주세요.";
  return "";
}

// 오늘~마감을 주(또는 2주·달) 단위로 나눈 목록. 정리 담당은 이 줄에 할 일만 채운다.
function 일정칸(오늘, 마감) {
  const d0 = new Date(오늘 + "T00:00:00Z"), d1 = new Date(마감 + "T00:00:00Z");
  const 일수 = Math.round((d1 - d0) / 86400000);
  if (!(일수 >= 0)) return { 지남: true, 줄: [] };
  const 간격 = 일수 > 112 ? 30 : 일수 > 56 ? 14 : 7;
  const 단위 = 간격 === 30 ? "구간" : 간격 === 14 ? "2주" : "주차";
  const md = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const 줄 = [];
  for (let s = 0, n = 1; s <= 일수; s += 간격, n++) {
    const a = new Date(d0.getTime() + s * 86400000);
    const b = new Date(d0.getTime() + Math.min(s + 간격 - 1, 일수) * 86400000);
    줄.push(`- ${n}${단위 === "주차" ? "주차" : "번째 " + 단위} (${md(a)}~${md(b)}): `);
  }
  return { 지남: false, 줄, 일수 };
}

const 외국문자 = /[Ͱ-ϿЀ-ӿ぀-ヿ一-鿿]/; // 무료 모델이 가끔 섞는 그리스·러시아·일본·한자

// ── 2. 정리 담당(1호)
function 정리지시(오늘, 일정) {
  const 일정안내 = 일정.지남
    ? "마감이 이미 지났습니다. 【준비 일정】 칸에는 '마감 지남' 한 줄만 씁니다."
    : `【준비 일정】 칸은 아래 줄을 순서와 날짜 그대로 쓰고, 콜론 뒤에 할 일만 한 줄씩 채웁니다.
할 일은 당신이 제안하는 계획입니다. 공고의 제출물을 마감 안에 만들 수 있게 구체적으로 씁니다. 빈 줄로 두지 않습니다.
판단이 '불가'이면 이 칸에는 '참가 불가라 생략' 한 줄만 씁니다.
${일정.줄.join("\n")}`;
  return `당신은 아래 회사의 정리 담당입니다.
${회사소개}

[반드시 지킬 기준]
${줄목록(기준)}

[규칙]
- 공고에 없는 사실은 절대 지어내지 않습니다. 모르는 것은 '확인 필요'에 적습니다.
- 마감일·참가 자격·제출물은 공고 문장을 그대로 옮깁니다 (따옴표 사용).
- 참가 가능 판단은 [내 상황]을 공고의 참가 자격과 비교해서 정합니다.
- 오늘 날짜는 ${오늘} 입니다.
- ${일정안내}
- 한국어(한글)로만 씁니다. 한자·러시아 글자 등 다른 문자를 섞지 않습니다.
- 아래 형식만 씁니다. 다른 말은 덧붙이지 않습니다.

【판단】 가능 / 불가 / 확인 필요 중 하나
【근거】 "판단의 근거가 된 공고 문장 그대로"
【내 상황과 비교】 내 상황을 위 근거와 비교한 한 줄
【마감】 "공고 문장 그대로"
【참가 자격】 "공고 문장 그대로"
【제출물】
- "공고 문장 그대로"
【준비 일정】
(위 안내대로)
【확인 필요】
- 공고에 없거나 애매해서 주최 측·본인이 확인할 것 (없으면 "없음")`;
}

// ── 3. 검토 담당(2호) — 고치지 않고 판정만 한다.
//    무료 모델에게 "통과냐 보류냐"를 통째로 맡기면 맞는 결과도 엉뚱한 이유로 보류한다 (12-10 시험).
//    그래서 검사기준을 둘로 나눈다.
//      검사기준 1 (원문과 다르거나 빠짐) — 따옴표로 옮긴 문장이 공고에 그대로 있는지 글자로 대조한다.
//      검사기준 2·3 (지어냄, 판단과 근거 불일치) — 검토 AI 에게 예/아니오로 묻는다.
const 검토지시 = `당신은 아래 회사의 검토 담당입니다. 결과를 고치지 않습니다. 예/아니오로 판정만 합니다.
${회사소개}

[틀렸다고 보는 기준]
${줄목록(검사기준)}

공고 원문, 내 상황, 정리 결과를 보고 답합니다.
- judgment_ok: 【판단】(가능/불가/확인 필요)이 【근거】의 공고 문장과 [내 상황]을 비교했을 때 맞으면 true.
  예) 자격이 '고등학생'인데 내 상황이 대학생이고 판단이 '불가' → true. 자격이 '대학생'인데 판단이 '불가' → false.
- invented: 따옴표 밖에 공고에 없는 사실(상금, 접수 기간, 자격, 제출물 등)을 공고에 있는 것처럼 새로 적었으면 true.
  【준비 일정】의 할 일, 【내 상황과 비교】 설명, 【확인 필요】 항목은 지어낸 것이 아닙니다.`;

const 검토스키마 = {
  type: "object",
  properties: { judgment_ok: { type: "boolean" }, invented: { type: "boolean" } },
  required: ["judgment_ok", "invented"],
};

// 검사기준 1: 따옴표 안 문장이 공고에 그대로 있는가 (띄어쓰기·문장부호 차이는 무시)
const 정규화 = (t) => String(t).replace(/[\s"'“”‘’.,·:;()\[\]~\-]/g, "");
function 원문대조(결과, 공고) {
  const 공고n = 정규화(공고);
  const 빠짐 = [];
  for (const 줄 of 결과.split("\n")) {
    if (/【(내 상황과 비교|준비 일정|확인 필요)】/.test(줄)) continue;
    for (const m of 줄.matchAll(/["“]([^"”]{4,})["”]/g)) {
      if (!공고n.includes(정규화(m[1]))) 빠짐.push(m[1]);
    }
  }
  if (!/【마감】/.test(결과)) 빠짐.push("【마감】 칸 없음");
  if (!/【참가 자격】/.test(결과)) 빠짐.push("【참가 자격】 칸 없음");
  return 빠짐;
}

function 오늘값(s) {
  if (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 한국 시간
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const 디버그 = new URL(request.url).searchParams.get("debug") === "1";

  let 공고 = "", 상황 = "", 오늘 = "";
  try {
    const b = await request.json();
    공고 = (b && typeof b.공고 === "string") ? b.공고.trim() : "";
    상황 = (b && typeof b.상황 === "string") ? b.상황.trim().slice(0, 500) : "";
    오늘 = 오늘값(b && b.오늘);
  } catch { 오늘 = 오늘값(); }

  const 단계 = []; // 화면에 보여 줄 직원별 진행 기록

  // 모델을 부르기 전에 거르는 1차 멈춤. 한도도 아끼고, 멈춤이 눈에 보입니다.
  if (공고.length < 30) {
    단계.push({ 직원: "비서실장", 한일: "되물음", 내용: "공모전 공고 글을 붙여넣어 주세요." });
    return Response.json({ 상태: "물음", 내용: "공모전 공고 글을 붙여넣어 주세요. 사이트에서 공고 본문을 전체 선택해 복사하면 됩니다.", 단계 });
  }
  const 잘림 = 공고.length > 공고최대;
  if (잘림) 공고 = 공고.slice(0, 공고최대);

  const 자료 = `[오늘 날짜] ${오늘}\n\n[내 상황]\n${상황 || "(적지 않음)"}\n\n[공모전 공고]\n${공고}`;
  let 원문 = "";

  try {
    // 1. 비서실장 — 공고 확인 후 멈춤 판정
    const 확인 = 객체로(await 부르기(env, 비서실장지시, 자료, { 스키마: 비서실장스키마, 최대: 120 }));
    const 질문 = 멈춤판정(확인, 상황);
    if (질문) {
      단계.push({ 직원: "비서실장", 한일: "되물음", 내용: 질문 });
      return Response.json({ 상태: "물음", 내용: 질문, 단계 });
    }
    const 일정 = 일정칸(오늘, 확인.deadline);
    단계.push({ 직원: "비서실장", 한일: "접수",
      내용: 일정.지남 ? `마감(${확인.deadline})이 지났지만 정리는 맡겼습니다.` : `마감 ${확인.deadline}, ${일정.일수}일 남음. 정리 담당에게 넘겼습니다.` });

    // 2. 정리 담당 (다른 나라 글자가 섞이면 한 번 다시)
    const 쓰기 = async (추가 = "") => {
      let t = 글로(await 부르기(env, 정리지시(오늘, 일정), 자료 + 추가, { 최대: 900 })).trim();
      if (외국문자.test(t)) t = 글로(await 부르기(env, 정리지시(오늘, 일정), 자료 + 추가 + "\n\n(한글로만 다시 쓰세요.)", { 최대: 900 })).trim();
      return t;
    };
    let 결과 = await 쓰기();
    원문 = 결과;
    단계.push({ 직원: "정리 담당", 한일: "작성", 내용: "판단과 체크리스트를 썼습니다." });

    // 3. 검토 담당. 원문과 다른 인용이 있을 때만 정리 담당이 한 번 다시 쓴다.
    let 통과 = false, 이유 = "";
    for (let 회차 = 1; 회차 <= 2; 회차++) {
      const 빠짐 = 원문대조(결과, 공고);
      const 답 = 객체로(await 부르기(env, 검토지시, `${자료}\n\n[정리 결과]\n${결과}`, { 스키마: 검토스키마, 최대: 80 }));
      const 문제 = [];
      if (빠짐.length) 문제.push(`공고 원문과 다른 인용: ${빠짐.slice(0, 2).map((x) => `"${x.slice(0, 40)}"`).join(", ")}`);
      if (답 && 답.invented === true) 문제.push("공고에 없는 사실을 적은 곳이 있음");
      if (답 && 답.judgment_ok === false) 문제.push("판단이 근거·내 상황과 맞지 않음");
      통과 = 문제.length === 0;
      이유 = 통과 ? "검사기준 세 줄에 걸리는 곳 없음" : 문제.join(" / ");
      단계.push({ 직원: "검토 담당", 한일: 통과 ? "통과" : "보류", 내용: 이유 });
      if (통과 || 회차 === 2 || !빠짐.length) break;
      결과 = await 쓰기(`\n\n[이전 결과]\n${결과}\n\n[검토 담당의 보류 이유]\n아래 인용이 공고 원문에 그대로 없습니다. 공고 문장을 글자 그대로 옮겨 다시 쓰세요.\n${빠짐.join("\n")}`);
      원문 = 결과;
      단계.push({ 직원: "정리 담당", 한일: "다시 작성", 내용: "공고 문장을 그대로 옮겨 다시 썼습니다." });
    }

    const 본문 = {
      상태: "답",
      내용: 결과 || "답을 만들지 못했습니다.",
      검토: { 판정: 통과 ? "통과" : "보류", 이유 },
      단계,
    };
    if (잘림) 본문.알림 = `공고가 길어서 앞부분 ${공고최대}자만 읽었습니다. 마감·자격이 뒤쪽에 있으면 그 부분만 다시 붙여넣어 주세요.`;
    if (디버그) 본문._원문 = 원문.slice(0, 600);
    return Response.json(본문);
  } catch {
    return Response.json(
      { 상태: "오류", 내용: "지금은 답할 수 없습니다. 오늘 무료 한도(한국 시간 오전 9시 초기화)를 넘었거나 모델 이름이 틀렸을 수 있습니다.", 단계 },
      { status: 503 },
    );
  }
}
