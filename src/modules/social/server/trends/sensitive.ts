/**
 * News a brand must not build a post on: death, disaster, crime, war, politics, conflicts about
 * religion, health scares. A plain word list that rather stops too much than too little; it is used
 * on what the AI gets and once more on what it gives back. Festivals and greetings pass.
 */
const ENGLISH = [
  // death and accidents
  String.raw`dies|died|dead(?! ?(?:skin|cells?|stock|lifts?|lines?|sea))|deaths?|deadly|passed away|passes away|demise|funeral|obituary|mourn(?:s|ed|ing)?|condolences?|suicides?|killed|kills(?! (?:germs|bacteria|\d))|killings?|fatal(?:ly|ity|ities)?|martyr(?:s|ed)?|accidents?|stampede|collapsed?|drown(?:s|ed|ing)?|(?:air|flight|plane|jet|helicopter|chopper|train|car|bus|truck|bike|road) (?:crash(?:es|ed)?|collision)|hijack(?:s|ed|ing)?|injured|casualt(?:y|ies)|derail(?:s|ed|ment)?`,
  // disaster
  String.raw`earthquakes?|floods?|flooding|cyclones?|landslides?|tsunami|cloudbursts?|wildfires?|catch(?:es)? fire|caught fire|fire (?:breaks|broke) out|explosions?|tragedy|tragic|disasters?|rescue operation`,
  // crime and courts
  String.raw`murder(?:s|ed|er)?|rap(?:e|es|ed|ist)|molest(?:ed|ation)?|assault(?:s|ed)?|kidnap(?:s|ped|ping)?|robbery|stabb(?:ed|ing)|shot dead|mass shooting|gunm[ae]n|gunfire|open(?:s|ed)? fire|shootout|arrest(?:s|ed)?|jail(?:ed)?|bail|police|convict(?:ed|ion)?|accused|scams?|frauds?|drug bust|trafficking`,
  // war and terror
  String.raw`terror(?:ist|ists|ism)?|bomb(?:s|ing|ings)?|blasts? in|missiles?|air ?strikes?|drone attack|attacks? (?:on|in)|war|ceasefire|militants?|encounter killing|surgical strike|operation sindoor`,
  // politics
  String.raw`elections?|by-?polls?|exit polls?|lok sabha|rajya sabha|vidhan sabha|parliament|assembly polls?|bjp|aap party|congress|rahul gandhi|modi|supreme court|high court|waqf|amit shah|kejriwal|yogi adityanath|mamata banerjee|chief minister|prime minister|minister|trump|politics|political|politicians?|protests?|bandh`,
  // conflicts about religion and caste
  String.raw`riots?|communal|hindu[- ]muslim|clashes|blasphemy|lynch(?:ed|ing)?|hate speech|sectarian|mosque dispute|temple dispute|religious conversion|love jihad|caste violence|extremists?`,
  // health scares
  String.raw`outbreaks?|epidemic|pandemic|covid(?:-?19)?|corona ?virus|virus|nipah|bird flu|swine flu|hmpv|dengue|food poisoning|contaminated|critical condition|on ventilator|hospitali[sz]ed|heart attacks?|cardiac arrest`,
];
/** The same words as people type them in Latin letters. */
const HINGLISH = String.raw`maut|nidhan|hatya|dushkarm|balatkar|hadsa|bhukamp|dange|chunav|giraftar|aatank(?:i|wadi)?|mahamari|dhamaka blast`;
const HINDI = [
  'मौत',
  'मृत्यु',
  'निधन',
  'हत्या',
  'आत्महत्या',
  'शव',
  'हादसा',
  'हादसे',
  'दुर्घटना',
  'भूकंप',
  'बाढ़',
  'दुष्कर्म',
  'बलात्कार',
  'गिरफ्तार',
  'गिरफ़्तार',
  'पुलिस',
  'आतंकी',
  'आतंकवादी',
  'आतंक',
  'हमला',
  'हमले',
  'युद्ध',
  'विस्फोट',
  'दंगा',
  'दंगे',
  'चुनाव',
  'सांप्रदायिक',
  'महामारी',
  'वायरस',
  'कोरोना',
  'मंत्री',
  'प्रधानमंत्री',
  'मुख्यमंत्री',
];

// \b knows only Latin letters, so the edges are written out for both scripts.
const LETTER = String.raw`[\p{L}\p{M}\p{N}]`;
const SENSITIVE = new RegExp(
  `(?<!${LETTER})(?:${[...ENGLISH, HINGLISH, ...HINDI].join('|').normalize('NFC')})(?!${LETTER})`,
  'iu'
);

export function isSensitive(...texts: (string | null | undefined)[]): boolean {
  return texts.some((text) => {
    if (!text) return false;
    // "#PlaneCrash" and "plane_crash" are read as the words in them.
    const words = text.normalize('NFC').replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2');
    return SENSITIVE.test(words.replace(/[_\s]+/g, ' '));
  });
}
