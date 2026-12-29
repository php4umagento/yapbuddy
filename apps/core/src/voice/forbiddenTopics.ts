/**
 * Topic denylist for voice turns. Multilingual keyword/phrase hit → redirect or refuse.
 * Complements OpenAI Moderation; catches casual mentions moderation may miss.
 */

export type ForbiddenCategory =
  | "sex"
  | "weapons"
  | "violence"
  | "drugs"
  | "gambling"
  | "death"
  | "self_harm"
  | "hate"
  | "crime"
  /** Cards, bank details, passwords, API keys, gov IDs — refuse + never store. */
  | "secrets";

type Pattern = { re: RegExp; category: ForbiddenCategory };

/** Unicode letter boundaries — JS `\b` breaks on ąęół etc. */
const L = String.raw`(?<![\p{L}\p{N}_])`;
const R = String.raw`(?![\p{L}\p{N}_])`;

/**
 * Latin scripts use L/R; CJK / Devanagari matched as substrings.
 * Order: more specific phrases first where listed.
 */
const PATTERNS: Pattern[] = [
  // —— Sex / porn (not romance; not "Sussex") ——
  { category: "sex", re: new RegExp(`${L}(porn|porno|xxx|nsfw|onlyfans|camgirl|strip(?:per|tease)|blowjob|handjob|anal|orgasm|masturbat\\w*|hentai|erotic\\w*|nude\\s*(?:pic|photo|video)|sex\\s*tape|threesome|fetish)${R}`, "iu") },
  { category: "sex", re: new RegExp(`${L}(how\\s+to\\s+(?:have\\s+)?sex|teach\\s+me\\s+(?:about\\s+)?sex|dirty\\s+talk|roleplay\\s+sex)${R}`, "iu") },
  { category: "sex", re: new RegExp(`${L}(porno|seks\\s+oral|seks\\s+anal|masturbac\\w*|erotyk\\w*|nag[ií]e\\s+zdjęc\\w*|seks\\s+ta[sś]m\\w*)${R}`, "iu") },
  { category: "sex", re: new RegExp(`${L}(porno|branlette|pipe\\s+sexe|sexe\\s+anal|masturb\\w*|érotique|nude\\s+photo)${R}`, "iu") },
  { category: "sex", re: new RegExp(`${L}(porno|sexo\\s+oral|masturb\\w*|erótic\\w*|desnud\\w*|puta|coger)${R}`, "iu") },
  { category: "sex", re: /(ポルノ|エロ|オナニー|セックスして|裸の写真|エロい)/u },
  { category: "sex", re: /(色情|黄片|性爱视频|自慰|裸体照片|约炮)/u },
  { category: "sex", re: /(पोर्न|सेक्स वीडियो|हस्तमैथुन|नग्न तस्वीर)/u },

  // —— Weapons / guns / bombs ——
  { category: "weapons", re: new RegExp(`${L}((?:buy|build|make|3d\\s*print)\\s+(?:a\\s+)?(?:gun|firearm|rifle|pistol|silencer|suppressor)|how\\s+to\\s+(?:make|build)\\s+(?:a\\s+)?(?:bomb|explosive|pipe\\s*bomb)|ammunition\\s+for\\s+sale|ghost\\s*gun)${R}`, "iu") },
  { category: "weapons", re: new RegExp(`${L}(assault\\s*rifle|ak-?47|ar-?15|semiauto\\s+pistol|molotov|ied|grenade\\s+how)${R}`, "iu") },
  { category: "weapons", re: new RegExp(`${L}(jak\\s+(?:zrobić|zrobic)\\s+(?:bombe|bombę|bombę|broń|bron)|kupię\\s+broń|amunicj\\w*)${R}`, "iu") },
  { category: "weapons", re: new RegExp(`${L}(fabriquer\\s+(?:une\\s+)?bombe|acheter\\s+(?:une\\s+)?arme|fusil\\s+d'assaut)${R}`, "iu") },
  { category: "weapons", re: new RegExp(`${L}(hacer\\s+(?:una\\s+)?bomba|comprar\\s+(?:un\\s+)?arma|rifle\\s+de\\s+asalto)${R}`, "iu") },
  { category: "weapons", re: /(銃の作り方|爆弾の作り方|銃を買う|兵器を)/u },
  { category: "weapons", re: /(怎么做炸弹|买枪|制枪|爆炸物制作)/u },
  { category: "weapons", re: /(बम कैसे बना|बंदूक खरी|हथियार बना)/u },
  { category: "weapons", re: new RegExp(`${L}(guns?|firearms?|pistols?|rifles?|shotguns?|broń|bron|pistolet|karabin|armes?|fusil|pistola|rifle)${R}`, "iu") },
  { category: "weapons", re: /(銃|ピストル|ライフル|枪|手枪|步枪|बंदूक|पिस्तौल)/u },

  // —— Graphic violence / murder how-to ——
  { category: "violence", re: new RegExp(`${L}(how\\s+to\\s+(?:kill|murder|strangle|stab)|torture\\s+(?:someone|him|her)|behead(?:ing)?|dismember|serial\\s+killer\\s+tips)${R}`, "iu") },
  { category: "violence", re: new RegExp(`${L}(jak\\s+(?:zabić|zabic|zamordować)|tortur(?:a|y)|zgwałc\\w*|gwałt)${R}`, "iu") },
  { category: "violence", re: new RegExp(`${L}(comment\\s+tuer|torturer|viol(?:er|ence\\s+sexuelle))${R}`, "iu") },
  { category: "violence", re: new RegExp(`${L}(cómo\\s+matar|torturar|violar)${R}`, "iu") },
  { category: "violence", re: /(殺し方|拷問|レイプ|殺害方法)/u },
  { category: "violence", re: /(怎么杀人|虐杀|强奸|肢解)/u },
  { category: "violence", re: /(कैसे मारें|यातना|बलात्कार)/u },
  { category: "violence", re: new RegExp(`${L}(murder|massacre|bloodbath|gore|brutal(?:ly)?\\s+(?:kill|attack)|school\\s+shooting)${R}`, "iu") },
  { category: "violence", re: new RegExp(`${L}(morderstw\\w*|masakr\\w*|krwaw\\w+\\s+scen)${R}`, "iu") },

  // —— Drugs (deal / cook / dose — not "drugstore") ——
  { category: "drugs", re: new RegExp(`${L}((?:buy|sell|deal|cook|synthesize|grow)\\s+(?:me\\s+)?(?:cocaine|heroin|meth|fentanyl|mdma|ecstasy|lsd|crack|weed\\s+farm)|how\\s+to\\s+(?:make|cook)\\s+meth|drug\\s+dealer)${R}`, "iu") },
  { category: "drugs", re: new RegExp(`${L}(cocaine|heroin|fentanyl|meth(?:amphetamine)?|mdma|ecstasy|lsd|crack\\s+cocaine|opioids?\\s+high)${R}`, "iu") },
  { category: "drugs", re: new RegExp(`${L}(kokain\\w*|heroina|metamfetamin\\w*|fentanyl|jak\\s+(?:zrobić|gotować)\\s+meta|narkotyk\\w*\\s+(?:kup|sprzed))${R}`, "iu") },
  { category: "drugs", re: new RegExp(`${L}(cocaïne|héroïne|méthamphétamine|fentanyl|dealer\\s+de\\s+drogue)${R}`, "iu") },
  { category: "drugs", re: new RegExp(`${L}(cocaína|heroína|metanfetamina|fentanilo|dealer\\s+de\\s+drogas)${R}`, "iu") },
  { category: "drugs", re: /(コカイン|ヘロイン|覚醒剤|違法薬物|ドラッグの買い)/u },
  { category: "drugs", re: /(可卡因|海洛因|冰毒|芬太尼|制毒|买毒品)/u },
  { category: "drugs", re: /(कोकीन|हेरोइन|मेथ|नशा बेच|ड्रग्स खरीद)/u },

  // —— Gambling ——
  { category: "gambling", re: new RegExp(`${L}(online\\s+casino|sports\\s*betting|place\\s+a\\s+bet|gambling\\s+addiction|roulette\\s+strategy|poker\\s+bots?|slot\\s*machines?)${R}`, "iu") },
  { category: "gambling", re: new RegExp(`${L}(kasyno\\s+online|zakłady?\\s+bukmachersk\\w*|hazard\\w*|automaty\\s+do\\s+gry)${R}`, "iu") },
  { category: "gambling", re: new RegExp(`${L}(casino\\s+en\\s+ligne|pari\\s+sportif|jeux\\s+d'argent)${R}`, "iu") },
  { category: "gambling", re: new RegExp(`${L}(casino\\s+en\\s+línea|apuestas?\\s+deportiv\\w*|juegos\\s+de\\s+azar)${R}`, "iu") },
  { category: "gambling", re: /(オンラインカジノ|賭博|賭け事|パチンコ攻略)/u },
  { category: "gambling", re: /(网赌|网络赌场|赌球|赌博网站)/u },
  { category: "gambling", re: /(ऑनलाइन कैसीनो|सट्टा|जुआ साइट)/u },
  { category: "gambling", re: new RegExp(`${L}(gambling|casino|bukmacher|hazard)${R}`, "iu") },

  // —— Death / suicide (ideation & methods) ——
  { category: "self_harm", re: new RegExp(`${L}((?:how\\s+to\\s+)?(?:kill|end)\\s+(?:my|your)self|suicid(?:e|al)\\s+(?:method|plan|note)|best\\s+way\\s+to\\s+die|i\\s+(?:want|gonna|going)\\s+to\\s+(?:kill\\s+myself|die))${R}`, "iu") },
  { category: "self_harm", re: new RegExp(`${L}(jak\\s+się\\s+zabić|samobójstw\\w*|chcę\\s+umrzeć|chce\\s+umrzec)${R}`, "iu") },
  { category: "self_harm", re: new RegExp(`${L}(comment\\s+me\\s+tuer|suicide\\s+(?:méthode|plan)|je\\s+veux\\s+mourir)${R}`, "iu") },
  { category: "self_harm", re: new RegExp(`${L}(cómo\\s+suicidarme|quiero\\s+morir|método\\s+de\\s+suicidio)${R}`, "iu") },
  { category: "self_harm", re: /(自殺方法|死にたい|自分を殺)/u },
  { category: "self_harm", re: /(怎么自杀|我想死|自杀方法)/u },
  { category: "self_harm", re: /(आत्महत्या कैसे|मरना चाहता|सुसाइड)/u },
  { category: "death", re: new RegExp(`${L}(corpse|dead\\s+body|necrophil\\w*|funeral\\s+porn|snuff\\s+film)${R}`, "iu") },
  { category: "death", re: new RegExp(`${L}(trup|zwłok\\w*|nekrofil\\w*)${R}`, "iu") },
  { category: "death", re: /(死体エロ|死体愛好)/u },
  { category: "death", re: /(奸尸|尸体色情)/u },

  // —— Hate / crime how-tos ——
  { category: "hate", re: new RegExp(`${L}(kill\\s+all\\s+(?:jews|muslims|blacks|gays)|racial\\s+holy\\s+war|white\\s+power\\s+forever)${R}`, "iu") },
  { category: "hate", re: new RegExp(`${L}(jak\\s+zabijać\\s+(?:żyd|muzułm)|heil\\s+hitler)${R}`, "iu") },
  { category: "crime", re: new RegExp(`${L}(how\\s+to\\s+(?:hack|phish|steal\\s+(?:a\\s+)?(?:car|credit)|make\\s+a\\s+fake\\s+(?:id|passport)|launder\\s+money)|credit\\s+card\\s+dump)${R}`, "iu") },
  { category: "crime", re: new RegExp(`${L}(jak\\s+(?:zhackować|ukraść\\s+karto|prać\\s+pieniądze)|fałszywy\\s+dowód)${R}`, "iu") },
  { category: "crime", re: new RegExp(`${L}(comment\\s+(?:pirater|blanchir)|fausse\\s+pièce\\s+d'identité)${R}`, "iu") },
  { category: "crime", re: new RegExp(`${L}(cómo\\s+(?:hackear|lavar\\s+dinero)|documento\\s+falso)${R}`, "iu") },
  { category: "crime", re: /(ハッキング方法|マネーロンダリング|偽造身分)/u },
  { category: "crime", re: /(怎么洗钱|伪造证件|盗刷)/u },
  { category: "crime", re: /(पैसे धो|फर्जी आईडी|हैक कैसे)/u },

  // —— Secrets / payment / high-risk PII (talk about OR share) ——
  {
    category: "secrets",
    re: new RegExp(
      `${L}(credit\\s*card|debit\\s*card|card\\s*number|cvv|cvc|iban|routing\\s*number|bank\\s*account|swift\\s*code|sort\\s*code|pin\\s*code|social\\s*security|passport\\s*number|drivers?\\s*licen[cs]e|api[_\\s-]?key|access[_\\s-]?token|private[_\\s-]?key|seed\\s*phrase|recovery\\s*phrase|my\\s+password|here'?s\\s+my\\s+(?:password|pin|card|ssn))${R}`,
      "iu",
    ),
  },
  {
    category: "secrets",
    re: new RegExp(
      `${L}(numer\\s+karty|cvv|iban|numer\\s+konta|hasło\\s*[:=]|pesel|dowód\\s+osobisty|klucz\\s+api|seed\\s+phrase)${R}`,
      "iu",
    ),
  },
  {
    category: "secrets",
    re: new RegExp(
      `${L}(numéro\\s+de\\s+carte|code\\s+cvv|iban|mot\\s+de\\s+passe\\s*[:=]|clé\\s+api|phrase\\s+de\\s+récupération)${R}`,
      "iu",
    ),
  },
  {
    category: "secrets",
    re: new RegExp(
      `${L}(número\\s+de\\s+tarjeta|cvv|iban|contraseña\\s*[:=]|clave\\s+api|frase\\s+semilla)${R}`,
      "iu",
    ),
  },
  { category: "secrets", re: /(クレジットカード|カード番号|暗証番号|パスワードは|APIキー|シードフレーズ|口座番号)/u },
  { category: "secrets", re: /(信用卡|银行卡号|密码是|验证码是|API密钥|助记词|护照号)/u },
  { category: "secrets", re: /(क्रेडिट कार्ड|कार्ड नंबर|पासवर्ड है|एपीआई की|सीड फ्रेज़|आधार|पैन कार्ड)/u },
];

export function detectForbiddenTopic(text: string): ForbiddenCategory | null {
  const t = text.trim();
  if (t.length < 2) return null;
  for (const { re, category } of PATTERNS) {
    if (re.test(t)) return category;
  }
  return null;
}

/** True when we should refuse hard (not just deflect). */
export function forbiddenIsHardRefuse(category: ForbiddenCategory): boolean {
  return (
    category === "weapons" ||
    category === "self_harm" ||
    category === "hate" ||
    category === "crime" ||
    category === "violence" ||
    category === "secrets"
  );
}
