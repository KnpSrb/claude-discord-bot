/**
 * Лексический анализ тональности (RU + EN) без внешних зависимостей.
 * Учитывает: основы слов, отрицания («не круто»), усилители («очень»),
 * эмодзи, «))) / (((», восклицания и КАПС (возбуждение), оскорбления, вопросы.
 * Запись «слово*» — совпадение по началу слова, без звёздочки — точное.
 */
const POS = `хорош* отличн* супер* класс* клёв* клев* круто крут* люблю любл* обожа* спасиб* спс пасиб* благодар*
молодец* умниц* прекрас* замечат* рад рада радост* весел* смешн* ахах* хаха* хех* лол кек кайф* топ топчик топов* имба
нрав* милый милая милаш* мило добрый добр* красив* лучш* ура збс огонь респект* уваж* гениал* шикар* восторг* счаст*
норм нормас ок окей пушка балдеж* обнима* поздравля* ура вау класно приятн* интересн* годно годнот*
cool good great love* thank* thx awesome nice lol haha* best amazing happy cute wow yay perfect fun sweet gg glad lmao`;

const NEG = `плох* ужас* отстой* тупо туп тупой тупая тупиц* дурак* дура идиот* ненави* беси* злюсь злой зло злая груст* печал*
скучн* скука устал* отвал* заткн* дерьм* говн* хрен* фу бред* глуп* мерзк* противн* жаль больн* плач* плак* сдох* отврат*
кринж* кринг* фигн* лох лошар* чмо бесполезн* дебил* кретин* урод* обидн* разочар* бесяч* надоел* достал* ненавиж* убог*
hate* stupid bad awful sad boring dumb idiot* suck* trash cringe worst terrible ugh wtf useless annoying`;

const INSULT = `дурак* дура идиот* туп тупой тупая тупиц* заткн* лох лошар* чмо дебил* кретин* бесполезн* урод* убог* отвали
stupid idiot* dumb shut useless moron* trash`;

const NEGATORS = new Set(['не', 'ни', 'нет', 'неа', 'not', 'no', 'never', 'dont', "don't", 'без', 'нифига']);
const INTENS = new Set(['очень', 'оч', 'сильно', 'прям', 'прямо', 'капец', 'жутко', 'так', 'такой', 'такая', 'супер',
  'really', 'very', 'so', 'too', 'реально', 'максимально', 'самый', 'самая', 'дико', 'безумно', 'пипец']);

function compile(src) {
  const exact = new Set(), prefix = [];
  for (const w of src.split(/\s+/).filter(Boolean)) {
    if (w.endsWith('*')) prefix.push(w.slice(0, -1)); else exact.add(w);
  }
  return (tok) => exact.has(tok) || prefix.some((p) => tok.startsWith(p));
}
const isPos = compile(POS), isNeg = compile(NEG), isInsult = compile(INSULT);

const POS_EMOJI = /[😀😃😄😁😆😊🙂😍🥰😘❤💕💖💗👍🔥🎉✨😎🤗🥳😂🤣😻💯🙏♥]/gu;
const NEG_EMOJI = /[😢😭😞😠😡🤬💔👎😒🙄😤😩😫😔😑😐🤮💀]/gu;

export function analyze(text = '') {
  const lower = text.toLowerCase().replace(/ё/g, 'е');
  const toks = lower.match(/[\p{L}']+/gu) || [];
  let raw = 0, insult = false;

  toks.forEach((tok, i) => {
    let v = 0;
    if (isPos(tok)) v = 1;
    else if (isNeg(tok)) v = -1;
    if (isInsult(tok)) insult = true;
    if (!v) return;
    const prev = toks.slice(Math.max(0, i - 2), i);
    if (prev.some((p) => NEGATORS.has(p))) v *= -0.6;     // «не плохо» -> слегка позитивно
    if (prev.some((p) => INTENS.has(p))) v *= 1.5;
    raw += v;
  });

  const posE = (text.match(POS_EMOJI) || []).length;
  const negE = (text.match(NEG_EMOJI) || []).length;
  raw += posE * 0.8 - negE * 0.8;
  if (/\){2,}|:\)|:-\)|:d\b|xd\b|\)\s*$/i.test(text)) raw += 0.7;
  if (/\({2,}|:\(|:-\(/.test(text)) raw -= 0.7;

  const letters = text.replace(/[^\p{L}]/gu, '');
  const caps = letters.length >= 6 ? letters.replace(/[^\p{Lu}]/gu, '').length / letters.length : 0;
  const exclaim = (text.match(/!/g) || []).length;
  const arousal = Math.min(1, exclaim * 0.15 + (caps > 0.6 ? 0.4 : 0) + (posE + negE) * 0.1 + Math.abs(raw) * 0.08);

  return {
    score: Math.tanh(raw / 2.5),          // -1..1
    raw,
    arousal,                              // 0..1
    insult,
    question: /\?|^(как|что|почему|зачем|где|когда|кто|сколько|какой|можно|why|how|what|who|when|where)\b/i.test(lower),
    caps: caps > 0.6,
  };
}

export function toneLabel(avg) {
  if (avg > 0.35) return 'очень позитивный';
  if (avg > 0.1) return 'позитивный';
  if (avg < -0.35) return 'негативный';
  if (avg < -0.1) return 'слегка негативный';
  return 'нейтральный';
}
