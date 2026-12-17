// What a new WordPress site says before anyone writes a word: its default tagline, its first post ("Hello world!") and its
// sample page, in WordPress's own translations (translate.wordpress.org, read 2026-12-17).
import { decoded } from 'just-standards/sdk/site'

interface Defaults {
  /** the site's tagline (Settings → General) until WordPress 6.1, kept by every site that never changed it */
  tagline: string
  /** the first post's title */
  post: string
  /** how the first post's text starts */
  text?: string
  /** how the sample page's text starts */
  page?: string
}

const DEFAULTS: Record<string, Defaults> = {
  en: {
    tagline: 'Just another WordPress site',
    post: 'Hello world!',
    text: 'Welcome to WordPress. This is your first post.',
    page: "This is an example page. It's different from a blog post",
  },
  sk: {
    tagline: 'Len ďalšia WordPress stránka',
    post: 'Ahoj svet!',
    text: 'Vitajte vo WordPress. Toto je váš prvý článok. Upravte ho alebo',
    page: 'Toto je vzorová stránka. Je odlišná od blogu, pretože zostane na',
  },
  cs: {
    tagline: 'Další web používající WordPress',
    post: 'Ahoj všichni!',
    text: 'Vítejte ve WordPressu. Toto je váš první příspěvek. Můžete ho',
    page: 'Právě si prohlížíte ukázkovou stránku, která byla vytvořena',
  },
  de: {
    tagline: 'Eine weitere WordPress-Website',
    post: 'Hallo Welt!',
    text: 'Willkommen bei WordPress. Dies ist dein erster Beitrag. Bearbeite',
    page: 'Dies ist eine Beispielseite. Sie unterscheidet sich von Beiträgen, da',
  },
  pl: {
    tagline: 'Kolejna witryna oparta na WordPressie',
    post: 'Witaj, świecie!',
    text: 'Witamy w WordPressie. To jest twój pierwszy wpis. Edytuj go lub usuń,',
    page: 'Przykładowa strona. Strony są inne niż wpisy na blogu, ponieważ nie',
  },
  hu: {
    tagline: 'Egy újabb WordPress honlap',
    post: 'Helló Világ!',
    text: 'Üdvözlet a WordPress-ben! Ez az első bejegyzés, amelyet lehet akár',
    page: 'Ez egy mintaoldal. Az oldal különbözik a bejegyzéstől annyiban, hogy',
  },
  fr: {
    tagline: 'Un site utilisant WordPress',
    post: 'Bonjour tout le monde !',
    text: 'Bienvenue sur WordPress. Ceci est votre premier article. Modifiez-le',
    page: 'Ceci est une page d’exemple. C’est différent d’un article de blog',
  },
  es: {
    tagline: 'Otro sitio realizado con WordPress',
    post: '¡Hola, mundo!',
    text: 'Bienvenido a WordPress. Esta es tu primera entrada. Edítala o',
    page: 'Esta es una página de ejemplo. Es diferente a una entrada del blog',
  },
  it: {
    tagline: 'Un nuovo sito targato WordPress',
    post: 'Ciao mondo!',
    text: 'Ti diamo il benvenuto in WordPress. Questo è il tuo primo articolo.',
    page: 'Questa è una pagina di esempio. Differisce da un articolo di un blog',
  },
  pt: {
    tagline: 'Mais um site WordPress',
    post: 'Olá, mundo!',
    text: 'Boas-vindas ao WordPress. Este é o seu primeiro artigo. Edite-o ou',
    page: 'Isto é um exemplo de página. É diferente de um artigo porque fica no',
  },
  'pt-br': {
    tagline: 'Só mais um site WordPress',
    post: 'Olá, mundo!',
    text: 'Boas-vindas ao WordPress. Esse é o seu primeiro post. Edite-o ou',
    page: 'Esta é uma página de exemplo. É diferente de um post no blog porque',
  },
  nl: {
    tagline: 'En nog een WordPress site',
    post: 'Hallo wereld!',
    text: 'Welkom bij WordPress. Dit is je eerste bericht. Bewerk of verwijder',
    page: 'Dit is een voorbeeldpagina. Het is anders dan een blog bericht omdat',
  },
  da: {
    tagline: 'Endnu et WordPress-websted',
    post: 'Hej verden!',
    text: 'Velkommen til WordPress. Dette er dit første indlæg. Rediger eller',
    page: 'Dette er en eksempelside. Den er forskellig fra et blogindlæg fordi',
  },
  nb: {
    tagline: 'Bare enda et WordPress-nettsted',
    post: 'Hei, verden!',
    text: 'Velkommen til WordPress. Dette er ditt første innlegg. Rediger det',
    page: 'Dette er en eksempelside. Den er forskjellig fra ert innlegg fordi',
  },
  sv: {
    tagline: 'Ännu en WordPress-webbplats',
    post: 'Hej världen!',
    text: 'Välkommen till WordPress. Detta är ditt första inlägg. Du kan',
    page: 'Detta är en exempelsida. Den skiljer sig från ett blogginlägg genom',
  },
  is: {
    tagline: 'Frábær vefur í WordPress',
    post: 'Halló heimur!',
    text: 'Velkomin(n) í WordPress. Þetta er fyrsta færslan þín. Breyttu eða',
    page: undefined,
  },
  fo: { tagline: 'Bert ein onnur WordPress síða', post: 'Hey verðin!', text: undefined, page: undefined },
  fi: {
    tagline: 'Ihan uusi WordPress-sivusto',
    post: 'Moikka maailma!',
    text: 'Tervetuloa WordPressiin. Tämä on ensimmäinen artikkelisi. Muokkaa',
    page: 'Tämä on esimerkkisivu. Se eroaa artikkelista, sillä se pysyy omalla',
  },
  et: {
    tagline: 'Järjekordne WordPressi veebileht',
    post: 'Tere-tere!',
    text: 'Tere tulemast WordPressi. See on sinu esimene postitus. Võid seda',
    page: 'See on näidisleht. Postitustelehest erineb see sellepoolest, et',
  },
  lv: {
    tagline: 'Tikai vēl viena WordPress vietne',
    post: 'Sveika pasaule!',
    text: 'Esiet sveicināts WordPress. Šī ir jūsu pirmā ziņa. Rediģējiet vai',
    page: 'Šī ir piemēra lapa. Tā atšķiras no emuāra ziņas, jo paliks vienā',
  },
  lt: {
    tagline: 'Kol kas tik dar vienas WordPress tinklalapis',
    post: 'Pirmasis tinklalapio įrašas!',
    text: 'Sveikiname pasirinkus WordPress. Tai pirmasis Jūsų įrašas, galite jį',
    page: 'Tai yra puslapio pavyzdys. Puslapis šiek tiek skiriasi nuo įrašo, nes',
  },
  ro: {
    tagline: 'Doar un alt site web WordPress',
    post: 'Salut lume!',
    text: 'Bine ai venit la WordPress. Acesta este primul tău articol.',
    page: 'Acesta este un exemplu de pagină. O pagină este diferită de un',
  },
  hr: {
    tagline: 'Samo još jedna WordPress web-stranica',
    post: 'Dobar dan, svijete!',
    text: 'Dobro došli u WordPress. Ovo je vaša prva objava. Uredite je ili',
    page: 'Ovo je primjer stranice. Razlikuje se od blog objave jer se stalno',
  },
  sl: {
    tagline: 'Še eno spletišče WordPress',
    post: 'Pozdravljen svet!',
    text: 'Dobrodošli v WordPressu. To je vaš prvi prispevek. Lahko ga uredite',
    page: 'To je vzorčna stran. Drugačna je od prispevka bloga, ker bo ostala na',
  },
  bg: {
    tagline: 'Поредният WordPress сайт',
    post: 'Здравей, свят!',
    text: 'Добре дошли в WordPress. Това е първата ви публикация. Редактирайте я',
    page: 'Това е примерна страница. Тя е различна от блог публикацията, защото',
  },
  el: {
    tagline: 'Άλλος ένας ιστότοπος WordPress',
    post: 'Καλημέρα κόσμε!',
    text: 'Καλωσορίσατε στο WordPress! Αυτό είναι το πρώτο σας άρθρο. Αλλάξτε',
    page: 'Αυτή είναι μια σελίδα παράδειγμα. Είναι διαφορετική από ένα άρθρο στο',
  },
  ru: {
    tagline: 'Ещё один сайт на WordPress',
    post: 'Привет, мир!',
    text: 'Добро пожаловать в WordPress. Это ваша первая запись. Отредактируйте',
    page: 'Это пример страницы. От записей в блоге она отличается тем, что',
  },
  uk: {
    tagline: 'Просто ще один сайт на WordPress',
    post: 'Привіт, світ!',
    text: 'Ласкаво просимо до WordPress. Це ваш перший запис. Редагуйте або',
    page: 'Це приклад сторінки. Від записів у блозі вона відрізняється тим, що',
  },
  tr: {
    tagline: 'Bir başka WordPress sitesi',
    post: 'Merhaba dünya!',
    text: 'WordPress’e hoş geldiniz. Bu sizin ilk yazınız. Bu yazıyı düzenleyin',
    page: 'Bu örnek bir sayfadır. Bir blog yazısından farklıdır çünkü belirli',
  },
}

/** For comparing: lower case, one kind of quote and space. */
const plain = (text: string) => text.normalize('NFC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()

/** The address WordPress makes of a title: no accents, words joined by hyphens. */
const slug = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')

const all = Object.values(DEFAULTS)
const TAGLINES = new Set(all.map(site => plain(site.tagline)))
const TEXTS = all.flatMap(site => [site.text, site.page]).flatMap(text => (text ? [plain(text)] : []))
const POSTS = new Map(all.map(site => [plain(site.post), slug(site.post)]))

/**
 * The default tagline, when it is the whole text or a whole part of a title ("Acme – Just another WordPress site"): a
 * sentence about WordPress sites is prose.
 */
export function defaultTagline(text: string) {
  return [text, ...text.split(/\s[-–—|·•»:]\s/)].map(part => part.trim()).find(part => TAGLINES.has(plain(part)))
}

/** Whether a text starts as the first post or the sample page does. */
export const sampleText = (text: string) => TEXTS.some(start => plain(text).startsWith(start))

/**
 * A link to the first post: its title and the address WordPress gave it (`/ahoj-svet/`, or `?p=1` without permalinks). The
 * title alone isn't enough: "Ciao mondo!" greets visitors on real sites too.
 */
export function samplePost(link: { href: string; text: string }) {
  const address = POSTS.get(plain(link.text))
  if (!address) return false
  const [path = '', query = ''] = link.href.replace(/#.*$/, '').split('?')
  return slug(decoded(path.replace(/\/+$/, '').split('/').at(-1) ?? '')) === address || /(^|&)p=1(&|$)/.test(query)
}
