// Obscene words in Georgian, English and Russian, also when typed in Latin letters.
// Each pattern is tested against single words, so harmless words that merely contain
// one (ტრაქტორი, cocktail, употреблять) stay allowed.
const GEORGIAN = [
  /ყლე(?!ჭ)/, /^(შე)?ყლ(ი|ის|ს|ით|ია|იან.*|ოებ.*|ისთავ.*)$/, /ტყ(ვ)?ნ/, /ტყან/, /^(ნა|შე)?ბოზ(ი|ო|ის|ს|მა|ებ.*|ურ.*|ობ.*|ვრ.*|ვარ.*|იშვილ[იოს].*|იშვილ)?$/,
  /ტრაკ(?!ტ)/, /^მუტ(ელ|ლ)/, /კახპ/, /ძუკნ/, /პიდარ/, /პედარასტ/, /პედერასტ/, /ჩათლახ/, /ნაბიჭვ/, /^(შე)?სირ(ო|ობა|ები|ებო)$/, /^ყვერ(ი|ო|ებ.*|ზე|ის)$/,
  /მინეტ/, /ნაძირალ/, /დებილ/, /იდიოტ/, /კრეტინ/, /დეგენერატ/, /აჯვ[იამ](?!რ)/, /ჯვამ$/, /ფსამ$/, /^(პო|ნა)?ხუი/, /ბლიად/, /ბლიათ/, /ბლიაძ/, /^სუკა/, /პიზდ/, /^ფაქ(იუ|იუუ|ინგ|ოფ)?$/, /^ბიჩ(ი|ო)?$/, /^დედისტრ/,
];
const LATIN = [
  // English
  /f+u+c*k/, /^f+c*k+(ing|in|er|ed|u|off?)?$/, /^motherf/, /^(bull|dip|horse)?sh[i1]+t+(y|s|ty|ter|head|face)?$/, /b[i]+a?t?ch(es|y|ing|a|as)?$/, /^c+u+n+t+s?$/, /^(dumb|jack|bad|fat|smart)?as+(hole|holes|wipe|hat)$/, /^(dumb|jack)?ass(es)?$/, /^d+i+c+k+(s|head|heads|face)?$/, /^(suck)?cocks?(sucker|suckers)?$/,
  /^pus+(y|ies)$/, /^whor(e|es|ing)$/, /^sluts?(ty)?$/, /^nig{2,}(a|er|as|ers|az|uh)$/, /^fag(s|got|gots|ot)?$/, /^bastards?$/, /^twats?$/, /^wank(er|ers|ing)?$/, /^cum(shot|ming|slut)?$/, /^blowjobs?$/, /^penis/, /^vagina/, /^retard/, /^stfu$/, /^porn/,
  // Georgian in Latin letters
  /^(she)?[yq]le(o|s|ebi|ebo|oba|a|vdi)?$/, /^(she)?[yqk]lis?$/, /^(she)?kleo$/, /(mo|ga|da|mi|she|ca|cha)(g|m|v|u)?[iau]?t[yqk]v?a?n/, /^t[yqk]vn/, /^(na|she)?boz(i|o|is|ebi|ebo|ma|ishvil.*|vari|vro|vari)$/, /^(na|she)?bozandara$/, /^trak(i|is|shi|ze|o|ebi|s)$/, /^mut(eli|els|lis|lebi|elo)$/, /ka(x|kh)pa/, /^dzukn/, /p[ie]dar/, /cha?tla(x|kh|h)/, /nabi(ch|j|w)v/, /^(she)?siro$/, /^[yq]ver(i|ebi|ebs|ze)$/, /^minet/, /^debil/, /^idiot/, /^kretin/, /^nadzirala/,
  // Russian in Latin letters
  /^(na|po|o|ni)?(huy|xuy|hui|xui|khuy|hue(vo|sos|c|ta)|xue(vo|sos|c|ta))/, /^bl(y|i|j)a(t|d)/, /^suk[ai]$/, /pi[sz]d(a|e|u|i|o|ets|ec)/, /^(za|na|vy|u|po|do|ot|pod|raz)?(yeb|jeb|eb)(a|u|i|l)(t|l|n|s|$)/, /mudak/, /dolbo(y|j)?eb/, /^gandon/, /^zalup/, /^shlyux|^shluh/, /ubl[yu]+dok/, /^govno/, /^zhopa/,
];
const RUSSIAN = [
  /^(на|по|о|ни|а|от)?ху[йяеёию]/, /^хул[иья]$/, /^бл[яe](т|д|$)/, /^блть$/, /^(за|на|вы|у|по|до|подъ|отъ|съ|объ|об|про|пере|разъ|раз|изъ|из|въ|долбо|мозго|при|недо)?[её]б(а|у|л|и|н|ы|ё|е|о|$)/, /[её]бан/, /[её]бл[аио]/, /пизд/, /^пизж/, /^муд(ак|ач|ил|озв)/, /^сук(а|и|у|ин|ой)/, /^сучк[аиу]/, /^суч(ий|ар)/, /^шлюх/, /^шлюш/, /^(за|об|на)?говн/, /^жоп/, /^п[ие]д(о|а|е)?р(ас|ы|а|у|ом|$)/, /^педик/, /^г[ао]ндон/, /^залуп/, /^(за|вз|от)?дроч/, /^чмо$/, /^ублюд/, /^минет/, /^дерьм/, /^(ни)?хер(ня|ню|ни|ов|а|у|ом|$)/, /^похер/, /^(за|от|вы|пере)?трах(а|н|$)/, /^шалав/, /^(на)?срать$/, /^идиот/, /^дебил/, /^мраз/, /^пох(уй|ую)/,
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', '@': 'a', $: 's', '!': 'i' };
const TO_LATIN = { а: 'a', в: 'b', с: 'c', е: 'e', ё: 'e', н: 'h', і: 'i', к: 'k', м: 'm', о: 'o', р: 'p', т: 't', у: 'y', х: 'x' };
const TO_CYRILLIC = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', i: 'и', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
const swap = (word, map) => [...word].map((c) => map[c] ?? c).join('');

function rude(word) {
  // Stretched letters: ყლეეეო, fuuuck.
  const forms = [word, word.replace(/(.)\1+/gu, '$1')];
  const cyrillic = /\p{Script=Cyrillic}/u.test(word); const latin = /[a-z]/.test(word);
  if (cyrillic && latin) for (const f of [...forms]) forms.push(swap(f, TO_LATIN), swap(f, TO_CYRILLIC));
  return forms.some((f) => GEORGIAN.some((r) => r.test(f)) || LATIN.some((r) => r.test(f)) || RUSSIAN.some((r) => r.test(f)));
}

export function isProfane(text) {
  const words = [];
  let single = '';
  const flush = () => { if (single.length > 2) words.push(single); single = ''; };
  // NFD keeps й and ё whole only when recomposed, so accents are dropped from Latin letters alone.
  const clean = text.normalize('NFD').replace(/([a-z])\p{M}+/giu, '$1').normalize('NFC').toLowerCase();
  for (const chunk of clean.split(/\s+/)) {
    const plain = /\p{L}/u.test(chunk) ? swap(chunk.replace(/[!?.,]+$/, ''), LEET) : chunk;
    const parts = plain.split(/[^\p{L}]+/u).filter(Boolean);
    // f*ck, ყ.ლ.ე.ო: the marks inside a word are ignored too.
    words.push(...parts, parts.join(''));
    if (parts.length === 1 && [...parts[0]].length === 1) single += parts[0]; else flush();
  }
  flush();
  return words.some((w) => w && rude(w));
}
