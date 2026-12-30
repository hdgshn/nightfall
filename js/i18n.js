/* NIGHTFALL i18n — English is the source markup; Arabic replaces matching text nodes.
   Wiring (next pass): <script src="js/i18n.js"></script> before ui.js, then in main.js init():
     NFI18N.setLang(NFI18N.detect());
   Call NFI18N.setLang('ar'|'en') again after any dynamic label is rebuilt (NFI18N.reapply()).
   CSS side: html[dir=rtl] rules and logical properties (inset-inline, border-inline-start). */

const NFI18N = (() => {
  const AR = {
    // brand / menu
    'DEAD CITY': 'المدينة الميتة',
    'The city fell in one night. Nobody came to save it.': 'سقطت المدينة في ليلة واحدة، ولم يأتِ أحد لإنقاذها.',
    'DEPLOY': 'ابدأ المهمة',
    'Survive the dead city': 'انجُ من المدينة الميتة',
    'ARSENAL': 'الترسانة',
    'Weapons & loadout': 'الأسلحة والعدّة',
    'ONLINE': 'أونلاين',
    'Squads & rooms — incoming': 'فرق وغرف — قريبًا',
    'SETTINGS': 'الإعدادات',
    'Graphics, audio, controls': 'الرسوميات والصوت والتحكم',
    'INSTALL APP': 'تثبيت اللعبة',
    'Play offline, full screen': 'العب بدون إنترنت وبشاشة كاملة',
    'CREDITS': 'الشكر والتقدير',
    'SURVIVOR': 'الناجي',
    'BEST WAVE': 'أفضل موجة',
    'BEST KILLS': 'أفضل قتل',
    'PLAYER': 'اللاعب',
    'CREATED BY ENG. FADY MERZK': 'من تصميم المهندس فادي مرزق',
    'CLOSE': 'إغلاق',
    'BACK': 'رجوع',
    'RESUME': 'استكمال',
    'RETRY': 'حاول مرة أخرى',
    'MAIN MENU': 'القائمة الرئيسية',
    // settings
    'Graphics quality': 'جودة الرسوميات',
    'Shadows': 'الظلال',
    'Field of view': 'مجال الرؤية',
    'Mouse sensitivity': 'حساسية الماوس',
    'Master volume': 'مستوى الصوت',
    'Look sensitivity (touch)': 'حساسية النظر (لمس)',
    'Blood & gore': 'الدماء والعنف',
    'Low (fast)': 'منخفضة (أسرع)',
    'Medium': 'متوسطة',
    'High': 'عالية',
    'Low': 'منخفضة',
    'Off': 'إيقاف',
    'On': 'تشغيل',
    // hud
    'WAVE': 'موجة',
    'AMMO': 'الذخيرة',
    'RELOAD': 'تعبئة',
    'HEALTH': 'الصحة',
    'KILLS': 'قتل',
    'FIRE': 'نار',
    'AIM': 'تصويب',
    'JUMP': 'قفز',
    'CROUCH': 'انخفاض',
    'SPRINT': 'جري',
    'SWAP': 'تبديل',
  };

  const SKIP = new Set(['SCRIPT', 'STYLE', 'CANVAS', 'SELECT', 'OPTION', 'INPUT']);
  let lang = 'en';

  function walkReplace(fn) {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (n.parentElement && SKIP.has(n.parentElement.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach(fn);
  }

  // keep the original English in a data attribute so switching back is lossless
  function setLang(next) {
    lang = next === 'ar' ? 'ar' : 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.classList.toggle('lang-ar', lang === 'ar');
    try { localStorage.setItem('nf-lang', lang); } catch (e) {}
    walkReplace((n) => {
      if (!n.__nfEn) n.__nfEn = n.nodeValue;
      const key = n.__nfEn.trim();
      const ar = AR[key];
      if (lang === 'ar' && ar) n.nodeValue = n.__nfEn.replace(key, ar);
      else n.nodeValue = n.__nfEn;
    });
    return lang;
  }

  const detect = () => {
    let saved = null;
    try { saved = localStorage.getItem('nf-lang'); } catch (e) {}
    if (saved === 'ar' || saved === 'en') return saved;
    return (navigator.language || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  };

  return { setLang, detect, reapply: () => setLang(lang), get lang() { return lang; }, AR };
})();
