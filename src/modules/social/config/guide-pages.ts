import type { GuideEntry } from '../types/guide';
import { SOCIAL_BASE_PATH } from './navigation';

/** English, Hinglish. Words in “…” stand on the screen like that. */
type Pair = readonly [en: string, hi: string];

interface PageInput {
  /** The part behind /dashboard/social/. */
  path: string;
  nav: string;
  /** What the button and the title call it. */
  name: string;
  /** Only for a tab without its own menu item. */
  isTab?: boolean;
  words: string;
  what: Pair;
  things: readonly Pair[];
}

function page(input: PageInput): GuideEntry {
  const { path, nav, name, isTab, words, what, things } = input;
  return {
    id: `page-${isTab ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-') : nav}`,
    nav,
    href: `${SOCIAL_BASE_PATH}/${path}`,
    place: isTab ? name : undefined,
    isPage: true,
    title: { en: `What is “${name}” for?`, hi: `“${name}” page kis kaam ka hai?` },
    words,
    answer: { en: what[0], hi: what[1] },
    steps: { en: things.map(([en]) => en), hi: things.map(([, hi]) => hi) },
  };
}

/** One entry per menu item, and one per tab that people ask for by name. */
export const GUIDE_PAGES: readonly GuideEntry[] = [
  page({
    path: 'overview',
    nav: 'overview',
    name: 'Home',
    words: 'home dashboard overview start main page|होम|डैशबोर्ड',
    what: [
      'Home shows all clients at a glance: posts due, drafts, leads, inbox and followers.',
      'Home par sab clients ek nazar mein dikhte hain: aane wale posts, drafts, leads, inbox aur followers.',
    ],
    things: [
      [
        'See which client has posts due or chats waiting.',
        'Dekhein kis client ke posts aane wale hain ya chats jawab maang rahe hain.',
      ],
      [
        'Pick one client at the top to see only that client.',
        'Ek hi client dekhna ho to upar se client chunein.',
      ],
      [
        'Give new channels to the right client with “Sort channels”.',
        '“Sort channels” se naye channels sahi client ko dein.',
      ],
    ],
  }),
  page({
    path: 'insights',
    nav: 'insights',
    name: 'All insights',
    words:
      'all insights numbers sab client ke numbers ek jagah|combined report|total performance|इनसाइट्स|आंकड़े',
    what: [
      'All insights puts ads, Instagram, Facebook, Shopify, website and blog numbers in one place.',
      'All insights mein ads, Instagram, Facebook, Shopify, website aur blog ke numbers ek hi jagah hain.',
    ],
    things: [
      [
        'Choose the days at the top, such as “Last 30 days”.',
        'Upar din chunein, jaise “Last 30 days”.',
      ],
      ['Compare all clients in one table.', 'Sab clients ko ek table mein compare karein.'],
      [
        'Pick one client at the top for its full numbers.',
        'Ek client ke poore numbers ke liye upar se client chunein.',
      ],
    ],
  }),
  page({
    path: 'reports',
    nav: 'reports',
    name: 'Client reports',
    words: 'client report monthly pdf report mahine ki report|month report|मासिक रिपोर्ट|पीडीएफ',
    what: [
      'Client reports holds the monthly PDF report of each client.',
      'Client reports mein har client ki mahine wali PDF report hoti hai.',
    ],
    things: [
      ['Make one with “Generate PDF report”.', '“Generate PDF report” se nayi report banayein.'],
      ['Read it with “Download PDF”.', '“Download PDF” se report padhein.'],
      [
        'Owners and admins send it with “Send to client”.',
        'Owner ya admin “Send to client” se client ko bhejte hain.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=reports',
    nav: 'growth-reports',
    name: 'Growth reports',
    words: 'growth report daily weekly 15 days fortnight report|ग्रोथ रिपोर्ट',
    what: [
      'Growth reports has the daily, weekly and 15 day report of one client.',
      'Growth reports mein ek client ki daily, weekly aur 15 din ki report hoti hai.',
    ],
    things: [
      [
        'Pick one client at the top. The numbers need the “View ads” right.',
        'Upar se ek client chunein. In numbers ke liye “View ads” right chahiye.',
      ],
      ['Choose “Daily”, “Weekly” or “15 days”.', '“Daily”, “Weekly” ya “15 days” chunein.'],
      [
        'Read it, correct it, then approve it or copy the text.',
        'Report padhein, theek karein, phir approve karein ya text copy karein.',
      ],
    ],
  }),
  page({
    path: 'ads?platform=meta',
    nav: 'meta-ads',
    name: 'Meta Ads',
    words: 'meta ads facebook ads instagram ads campaign ads manager|मेटा एड्स|फेसबुक ऐड|विज्ञापन',
    what: [
      'Meta Ads shows the campaigns, spend and leads of Facebook and Instagram ads.',
      'Meta Ads mein Facebook aur Instagram ads ke campaigns, kharcha aur leads dikhte hain.',
    ],
    things: [
      [
        'See spend and results for the days you choose.',
        'Jo din chunein, uska kharcha aur results dekhein.',
      ],
      [
        'An owner or admin selects a campaign to pause it, turn it on or change its daily budget.',
        'Owner ya admin campaign select karke pause ya on karte hain, ya daily budget badalte hain.',
      ],
      [
        'Open “Ads Reporting” for a table you can export.',
        'Export wali table ke liye “Ads Reporting” kholein.',
      ],
    ],
  }),
  page({
    path: 'ads?platform=google',
    nav: 'google-ads',
    name: 'Google Ads',
    words: 'google ads adwords search ads youtube ads|गूगल ऐड|गूगल एड्स',
    what: [
      'Google Ads shows the spend, clicks and conversions of a client’s Google campaigns.',
      'Google Ads mein client ke Google campaigns ka kharcha, clicks aur conversions dikhte hain.',
    ],
    things: [
      [
        'See campaigns, ad groups and ads for the days you choose.',
        'Chune hue dinon ke campaigns, ad groups aur ads dekhein.',
      ],
      [
        'Open “Search terms” to see what people typed.',
        '“Search terms” mein dekhein ki logon ne kya search kiya.',
      ],
      [
        'An admin connects the login with “Connect Google Ads”.',
        'Admin “Connect Google Ads” se login jodte hain.',
      ],
    ],
  }),
  page({
    path: 'analytics?tab=publishing',
    nav: 'analytics',
    name: 'Instagram & Facebook',
    words:
      'analytics instagram facebook performance reach likes views followers|post performance|एनालिटिक्स|लाइक|रीच',
    what: [
      'This page shows how your Instagram and Facebook posts did: reach, likes, views and followers.',
      'Is page par dikhta hai ki Instagram aur Facebook posts kaise chale: reach, likes, views aur followers.',
    ],
    things: [
      [
        'Choose the days and a channel, then read “Published posts”.',
        'Din aur channel chunein, phir “Published posts” dekhein.',
      ],
      ['See the best time to post.', 'Post karne ka sabse achha time dekhein.'],
      [
        'Open “Audience & Competitors” for followers and competitors.',
        'Followers aur competitors ke liye “Audience & Competitors” kholein.',
      ],
      ['Save the numbers with “Download report”.', '“Download report” se numbers save karein.'],
    ],
  }),
  page({
    path: 'calendar',
    nav: 'calendar',
    name: 'Calendar',
    words: 'calendar posts planner content calendar month week|calender calandar|कैलेंडर',
    what: [
      'The Calendar is where posts are made, planned, checked and sent for approval.',
      'Calendar mein posts bante hain, plan hote hain, check hote hain aur approval ke liye jaate hain.',
    ],
    things: [
      ['Make a post with “Create post”.', '“Create post” se naya post banayein.'],
      ['Look at a day, a week, a month or a list.', 'Day, Week, Month ya List mein dekhein.'],
      [
        'Open “List” to find drafts, failed posts and posts with the client.',
        'Drafts, failed posts aur client ke paas gaye posts “List” mein milte hain.',
      ],
      [
        'Bring in many posts at once with “Import CSV”.',
        '“Import CSV” se ek saath bahut posts daalein.',
      ],
    ],
  }),
  page({
    path: 'ai-team',
    nav: 'ai-team',
    name: 'AI team',
    words: 'ai team researcher planner maker reviewer agents|एआई टीम',
    what: [
      'The AI team prepares a client’s month: research, plan, posts, check and a message to the client.',
      'AI team client ka poora mahina taiyaar karti hai: research, plan, posts, check aur client ke liye message.',
    ],
    things: [
      [
        'Pick one client. An admin switches the team on once per client.',
        'Ek client chunein. Admin har client ke liye team ek baar on karte hain.',
      ],
      [
        'Go step by step: Researcher, Planner, Maker, Reviewer, Client helper.',
        'Ek ek step karein: Researcher, Planner, Maker, Reviewer, Client helper.',
      ],
      [
        'You decide at every step. Nothing is posted by itself.',
        'Har step par faisla aapka hai. Apne aap kuch post nahi hota.',
      ],
    ],
  }),
  page({
    path: 'research',
    nav: 'research',
    name: 'Research',
    words: 'research client research market research padhai|रिसर्च',
    what: [
      'Research collects client data, competitors and reels, and makes a report and post ideas from them.',
      'Research mein client ka data, competitors aur reels jama hote hain, aur unse report aur post ideas bante hain.',
    ],
    things: [
      [
        'Pick one client. The AI team must be on for it.',
        'Ek client chunein. Uske liye AI team on honi chahiye.',
      ],
      [
        'Go through the five tabs from left to right.',
        'Paanch tabs ko left se right karte jaayein.',
      ],
      [
        'Save the ideas you like as drafts in the calendar.',
        'Jo ideas pasand aayein unhe calendar mein draft ki tarah save karein.',
      ],
    ],
  }),
  page({
    path: 'research?tab=data',
    nav: 'research',
    name: 'Research: Client data',
    isTab: true,
    words:
      'client data notes link pdf file upload brand details|client ki jaankari daalna|क्लाइंट डेटा|जानकारी',
    what: [
      'Client data is what you give the AI to read about a client: notes, web links and files.',
      'Client data woh hai jo aap AI ko padhne ke liye dete hain: notes, web links aur files.',
    ],
    things: [
      [
        'Press “Write a note”, “Add a link” or “Choose a file”.',
        '“Write a note”, “Add a link” ya “Choose a file” dabayein.',
      ],
      [
        'See what Podo Social already knows about the client.',
        'Dekhein ki Podo Social ko client ke baare mein pehle se kya pata hai.',
      ],
      [
        'Do not add passwords or private details of customers.',
        'Password ya customers ki private jaankari mat daalein.',
      ],
    ],
  }),
  page({
    path: 'research?tab=competitors',
    nav: 'research',
    name: 'Research: Competitors',
    isTab: true,
    words:
      'competitor compare competitors rival dusre brand|competitor comparison|कॉम्पिटिटर|प्रतियोगी|मुकाबला',
    what: [
      'Competitors compares the client’s Instagram with the accounts you add.',
      'Competitors tab client ke Instagram ko un accounts se compare karta hai jo aap jodte hain.',
    ],
    things: [
      [
        'Write an Instagram name or a website and press “Add”.',
        'Instagram name ya website likhein aur “Add” dabayein.',
      ],
      [
        'Compare followers, posts per week and usual likes and comments.',
        'Followers, hafte ke posts aur likes aur comments compare karein.',
      ],
      [
        'Only business and creator accounts can be read.',
        'Sirf business aur creator accounts padhe ja sakte hain.',
      ],
    ],
  }),
  page({
    path: 'research?tab=reels',
    nav: 'research',
    name: 'Research: Reels',
    isTab: true,
    words:
      'reel breakdown reel analysis scene by scene hook reel ko samajhna|reel kaise bani|रील समझना|रील ब्रेकडाउन',
    what: [
      'Reels takes one reel apart, scene by scene with its sound, and can write your own version.',
      'Reels tab ek reel ko scene by scene aur sound ke saath samjhata hai, aur aapka apna version likh sakta hai.',
    ],
    things: [
      [
        'Add a video file, or pick a reel from the list.',
        'Video file daalein, ya list se reel chunein.',
      ],
      [
        'Press “Take it apart”. This needs a Gemini key for the client.',
        '“Take it apart” dabayein. Iske liye client ki Gemini key chahiye.',
      ],
      [
        'Read the opening, the shots, the words and the sound.',
        'Opening, shots, words aur sound dekhein.',
      ],
      [
        'Press “Make our own version” for a reel in your own words.',
        'Apne words wali reel ke liye “Make our own version” dabayein.',
      ],
    ],
  }),
  page({
    path: 'research?tab=report',
    nav: 'research',
    name: 'Research: Report',
    isTab: true,
    words: 'research report findings market news ideas|रिसर्च रिपोर्ट',
    what: [
      'The research report says what works for the client, its competitors and the market, with sources.',
      'Research report batati hai ki client, competitors aur market mein kya chal raha hai, sources ke saath.',
    ],
    things: [
      [
        'Add client data, competitors or reels first.',
        'Pehle client data, competitors ya reels jodein.',
      ],
      [
        'Press “Make the report”. Its cost is shown before you press.',
        '“Make the report” dabayein. Kharcha dabane se pehle dikhta hai.',
      ],
      [
        'Tick “Give to planner and maker” on the ideas you want to use.',
        'Jo ideas use karne hain un par “Give to planner and maker” tick karein.',
      ],
    ],
  }),
  page({
    path: 'research?tab=calendar',
    nav: 'research',
    name: 'Research: Calendar ideas',
    isTab: true,
    words:
      'calendar ideas content plan post ideas month plan research se|ai calendar|content calendar|कंटेंट प्लान|पोस्ट आइडिया',
    what: [
      'Calendar ideas plans posts from the research and from your past posts.',
      'Calendar ideas research aur purane posts se naye posts ka plan banata hai.',
    ],
    things: [
      [
        'Choose the start day, how long and how many posts a week.',
        'Start ka din, kitne din ka plan aur har hafte ke posts chunein.',
      ],
      [
        'Press “Make the plan”, then read and change the posts.',
        '“Make the plan” dabayein, phir posts padhein aur badlein.',
      ],
      [
        'Save the ticked ones as drafts. Nothing is scheduled by itself.',
        'Tick kiye hue ideas drafts mein save karein. Apne aap kuch schedule nahi hota.',
      ],
    ],
  }),
  page({
    path: 'trends',
    nav: 'trends',
    name: 'Trends',
    words: 'trends trending viral topics kya chal raha hai|ट्रेंड|वायरल',
    what: [
      'Trends shows topics, reels and videos that are rising now, for one client.',
      'Trends mein ek client ke liye abhi chal rahe topics, reels aur videos dikhte hain.',
    ],
    things: [
      [
        'Look under “Topics”, “Instagram reels” or “YouTube, India”.',
        '“Topics”, “Instagram reels” ya “YouTube, India” dekhein.',
      ],
      [
        'Press “Write a post” on a topic to make a draft.',
        'Kisi topic par “Write a post” dabakar draft banayein.',
      ],
      ['Add your own find with “Add a trend”.', 'Khud dekha hua trend “Add a trend” se jodein.'],
    ],
  }),
  page({
    path: 'inbox',
    nav: 'inbox',
    name: 'Inbox',
    words: 'inbox messages comments dm direct message instagram message|इनबॉक्स|मैसेज|कमेंट',
    what: [
      'The Inbox has the comments and messages from Instagram, Facebook and the website.',
      'Inbox mein Instagram, Facebook aur website ke comments aur messages aate hain.',
    ],
    things: [
      ['Open a chat and answer it.', 'Chat kholein aur jawab dein.'],
      [
        'Set answers that go out by themselves under “Auto replies”.',
        'Apne aap jaane wale jawab “Auto replies” mein set karein.',
      ],
      [
        'Write answers you use often under “Saved replies”.',
        'Baar baar kaam aane wale jawab “Saved replies” mein likhein.',
      ],
      [
        'See how fast people got an answer under “Report”.',
        '“Report” mein dekhein ki jawab kitni jaldi gaya.',
      ],
    ],
  }),
  page({
    path: 'client-chat',
    nav: 'client-chat',
    name: 'Chat',
    words: 'chat client chat team chat group talk baat karna|चैट|टीम चैट|बात',
    what: [
      'Chat is for talking to clients and to your team inside Podo Social.',
      'Chat mein aap clients aur apni team se Podo Social ke andar baat karte hain.',
    ],
    things: [
      [
        'Open a client and write under “Reply to client”.',
        'Client kholein aur “Reply to client” mein likhein.',
      ],
      [
        'Use “Team note” for words the client must not see.',
        'Jo client ko nahi dikhna chahiye woh “Team note” mein likhein.',
      ],
      [
        'Press “New” to write to a teammate or start a group.',
        'Teammate ko likhne ya group banane ke liye “New” dabayein.',
      ],
    ],
  }),
  page({
    path: 'media',
    nav: 'media',
    name: 'Media',
    words: 'media library photos videos images gallery files|मीडिया|फोटो|वीडियो',
    what: [
      'Media keeps the photos and videos you use in posts.',
      'Media mein posts ke photos aur videos rakhe jaate hain.',
    ],
    things: [
      ['Add files with “Upload”.', '“Upload” se files daalein.'],
      [
        'Choose post, reel or story to see how it will look.',
        'Post, reel ya story chunkar dekhein ki kaisa lagega.',
      ],
      ['Find a file by its name.', 'File ko naam se dhoondhein.'],
    ],
  }),
  page({
    path: 'ai',
    nav: 'ai',
    name: 'AI assistant',
    words: 'ai assistant ai tools content studio copilot|एआई असिस्टेंट',
    what: [
      'The AI assistant holds the brand kit, the AI key and the tools that write posts and make pictures.',
      'AI assistant mein brand kit, AI key, aur posts likhne aur pictures banane ke tools hain.',
    ],
    things: [
      [
        'Fill in the brand kit first, so the AI knows the client.',
        'Pehle brand kit bharein, taaki AI client ko samjhe.',
      ],
      [
        'Make posts and reel scripts in “Content Studio”.',
        '“Content Studio” mein posts aur reel scripts banayein.',
      ],
      [
        'Let the AI draft next week with “Generate weekly plan”.',
        '“Generate weekly plan” se agle hafte ke drafts banwayein.',
      ],
      [
        'Open “AI video” for a voice, a presenter or a short clip.',
        'Voice, presenter ya chhoti clip ke liye “AI video” kholein.',
      ],
    ],
  }),
  page({
    path: 'whatsapp',
    nav: 'whatsapp',
    name: 'WhatsApp',
    words: 'whatsapp business watsapp whatsap wa|व्हाट्सएप|व्हाट्सऐप|वाट्सएप',
    what: [
      'WhatsApp has the chats, broadcasts and automatic messages of a client’s WhatsApp number.',
      'WhatsApp page par client ke number ki chats, broadcasts aur automatic messages hain.',
    ],
    things: [
      [
        'Pick one client. An owner or admin connects its number first.',
        'Ek client chunein. Pehle owner ya admin uska number jodte hain.',
      ],
      ['Answer customers in the chat list.', 'Chat list mein customers ko jawab dein.'],
      [
        'Set order messages, welcome messages and keyword replies.',
        'Order messages, welcome messages aur keyword replies set karein.',
      ],
      [
        'Send an approved template to many people.',
        'Approved template ek saath bahut logon ko bhejein.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=performance',
    nav: 'shopify',
    name: 'Shopify sales',
    words: 'shopify sales store orders bikri revenue|शॉपिफाई|बिक्री|ऑर्डर',
    what: [
      'Shopify sales shows a client’s store sales, orders and ad spend side by side.',
      'Shopify sales mein client ke store ki sales, orders aur ad ka kharcha saath mein dikhta hai.',
    ],
    things: [
      ['Pick one client at the top.', 'Upar se ek client chunein.'],
      [
        'See sales, best sellers, low stock and coupon codes.',
        'Sales, best sellers, low stock aur coupon codes dekhein.',
      ],
      [
        'Connect the store under “Setup” if it is empty.',
        'Khaali ho to “Setup” mein store jodein.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=website',
    nav: 'website',
    name: 'Website traffic',
    words:
      'website traffic visitors visits google analytics ga4 kitne log aaye|वेबसाइट|ट्रैफिक|विजिटर',
    what: [
      'Website traffic shows how many people visit the client’s website and where they come from.',
      'Website traffic mein dikhta hai ki website par kitne log aaye aur kahan se aaye.',
    ],
    things: [
      ['Pick one client at the top.', 'Upar se ek client chunein.'],
      ['See visits, sources and landing pages.', 'Visits, sources aur landing pages dekhein.'],
      [
        'Connect Google Analytics under “Setup” if it is empty.',
        'Khaali ho to “Setup” mein Google Analytics jodein.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=blogs',
    nav: 'blogs',
    name: 'Blogs',
    words: 'blog blogs article seo likhna|ब्लॉग|आर्टिकल',
    what: [
      'Blogs is where articles for the client’s website are written, checked and published.',
      'Blogs mein client ki website ke articles likhe, check aur publish hote hain.',
    ],
    things: [
      [
        'Add a topic with “Add topic”, then press “Write this blog”.',
        '“Add topic” se topic daalein, phir “Write this blog” dabayein.',
      ],
      ['Read it, change it, then press “Approve”.', 'Padhein, badlein, phir “Approve” dabayein.'],
      [
        'It goes live only when someone presses “Publish to the store”.',
        'Live tabhi hota hai jab koi “Publish to the store” dabaye.',
      ],
    ],
  }),
  page({
    path: 'clients',
    nav: 'clients',
    name: 'Clients',
    words: 'clients client list customers of agency brands|क्लाइंट|ग्राहक',
    what: [
      'Clients is the list of your clients, with their channels, ad accounts and portal logins.',
      'Clients mein aapke sab clients hain, unke channels, ad accounts aur portal logins ke saath.',
    ],
    things: [
      ['An admin adds one with “Add Client”.', 'Admin “Add Client” se naya client jodte hain.'],
      ['Change its channels with “Edit links”.', '“Edit links” se uske channels badlein.'],
      [
        'Make the client’s login under “Portal access”.',
        '“Portal access” mein client ka login banayein.',
      ],
      [
        'Choose what the client sees under “Portal control”.',
        '“Portal control” mein chunein ki client ko kya dikhe.',
      ],
    ],
  }),
  page({
    path: 'ops',
    nav: 'ops',
    name: 'Client desk',
    words: 'client desk retainer fees payment collection paisa baaki renewal|फीस|पेमेंट|बकाया',
    what: [
      'Client desk keeps the monthly fees, payments, renewals and services of your clients.',
      'Client desk mein clients ki monthly fees, payments, renewals aur services rehti hain.',
    ],
    things: [
      [
        'See what is overdue under “Collections”.',
        '“Collections” mein dekhein kiska payment baaki hai.',
      ],
      ['Press “Mark paid” when the money has come.', 'Paisa aa jaaye to “Mark paid” dabayein.'],
      [
        'Add a client or a payment with the buttons at the top.',
        'Upar ke buttons se client ya payment jodein.',
      ],
    ],
  }),
  page({
    path: 'leads',
    nav: 'leads',
    name: 'Leads',
    words: 'leads enquiry enquiries form fill naye customer|lead form|लीड|पूछताछ|इन्क्वायरी',
    what: [
      'Leads lists the people who filled in a lead form or wrote from an ad.',
      'Leads mein woh log hain jinhone form bhara ya ad se message kiya.',
    ],
    things: [
      ['Change the stage, such as Contacted or Won.', 'Stage badlein, jaise Contacted ya Won.'],
      [
        'Tick leads and press “Send WhatsApp” to message them.',
        'Leads tick karein aur “Send WhatsApp” dabakar message bhejein.',
      ],
      ['Send a lead on with “Send to CRM”.', '“Send to CRM” se lead aage bhejein.'],
    ],
  }),
  page({
    path: 'growth?tab=today',
    nav: 'growth',
    name: 'Growth desk & tasks',
    words: 'growth desk tasks to do today work team ka kaam|टास्क|आज का काम|काम',
    what: [
      'The Growth desk is the work table of one client: tasks, plans, content, creators and store.',
      'Growth desk ek client ki kaam ki table hai: tasks, plans, content, creators aur store.',
    ],
    things: [
      [
        'Pick a client, then see its tasks under “Today”.',
        'Client chunein, phir “Today” mein uske tasks dekhein.',
      ],
      ['Check finished tasks under “Review”.', 'Poore hue tasks “Review” mein check karein.'],
      ['Turn an idea into a brief in “Idea box”.', '“Idea box” mein idea se brief banayein.'],
      [
        'Connect the store, Google Analytics and the content sheet under “Setup”.',
        '“Setup” mein store, Google Analytics aur content sheet jodein.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=creators',
    nav: 'growth',
    name: 'Creators',
    isTab: true,
    words: 'creators influencer ugc collab influencer marketing|इन्फ्लुएंसर|क्रिएटर',
    what: [
      'Creators keeps who makes content for a client, what was agreed and what it brought.',
      'Creators mein likha rehta hai ki client ke liye kaun content banata hai, kya tay hua aur kitna fayda hua.',
    ],
    things: [
      ['Add a person with “Add creator”.', '“Add creator” se naya creator jodein.'],
      ['Write the deal, the dates and the coupon code.', 'Deal, dates aur coupon code likhein.'],
      [
        'See orders that came from a code or a tracked link.',
        'Code ya tracked link se aaye orders dekhein.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=products',
    nav: 'growth',
    name: 'Product posts',
    isTab: true,
    words: 'product posts product photo price post shopify product|प्रोडक्ट पोस्ट',
    what: [
      'Product posts makes ready pictures and captions from products in the client’s Shopify store.',
      'Product posts client ke Shopify products se pictures aur captions banata hai.',
    ],
    things: [
      ['Pick products from the store.', 'Store se products chunein.'],
      ['Choose the look and check the caption.', 'Look chunein aur caption check karein.'],
      [
        'Press “Save drafts”. Nothing is scheduled yet.',
        '“Save drafts” dabayein. Abhi kuch schedule nahi hota.',
      ],
    ],
  }),
  page({
    path: 'growth?tab=reviews',
    nav: 'growth',
    name: 'Customer reviews',
    isTab: true,
    words: 'customer review testimonial rating feedback google review|रिव्यू|समीक्षा|फीडबैक',
    what: [
      'Customer reviews turns a real review into a picture post and gives a Google review link with a QR code.',
      'Customer reviews asli review se picture post banata hai aur Google review ka link QR code ke saath deta hai.',
    ],
    things: [
      ['Paste a review or pick one from the inbox.', 'Review paste karein ya inbox se chunein.'],
      [
        'Tick that the customer agreed, then choose the look.',
        'Tick karein ki customer ne haan kaha, phir look chunein.',
      ],
      [
        'Copy the review link or print the QR card.',
        'Review link copy karein ya QR card print karein.',
      ],
    ],
  }),
  page({
    path: 'channels',
    nav: 'channels',
    name: 'Connect accounts',
    words: 'connect accounts channels link account jodna|चैनल|अकाउंट जोड़ना',
    what: [
      'Connect accounts links Instagram, Facebook, YouTube and other accounts to Podo Social.',
      'Connect accounts se Instagram, Facebook, YouTube aur doosre accounts Podo Social se judte hain.',
    ],
    things: [
      [
        'An admin adds an account with “Add channel”.',
        'Admin “Add channel” se account jodte hain.',
      ],
      [
        'Press “Reconnect” where it says “Reconnect needed”.',
        'Jahan “Reconnect needed” likha ho wahan “Reconnect” dabayein.',
      ],
      ['See how many accounts are active.', 'Dekhein kitne accounts active hain.'],
    ],
  }),
  page({
    path: 'automation',
    nav: 'automation',
    name: 'Auto-posting',
    words: 'auto posting automation rss feed webhook google sheets apne aap post|ऑटो पोस्ट|अपने आप',
    what: [
      'Auto-posting makes posts from a news or blog feed and links Google Sheets and other apps.',
      'Auto-posting news ya blog feed se posts banata hai, aur Google Sheets aur doosri apps jodta hai.',
    ],
    things: [
      [
        'Add a feed with “Add feed”. An active feed can post by itself.',
        '“Add feed” se feed jodein. Active feed apne aap post kar sakta hai.',
      ],
      [
        'An owner or admin connects Google Sheets with “Connect Google Account”.',
        'Owner ya admin “Connect Google Account” se Google Sheets jodte hain.',
      ],
      [
        'They can also tell another app about new posts with “Add webhook”.',
        'Woh “Add webhook” se doosri app ko naye post ki khabar bhi de sakte hain.',
      ],
    ],
  }),
  page({
    path: 'bio',
    nav: 'bio',
    name: 'Bio link page',
    words: 'bio link page link in bio linktree instagram bio|बायो लिंक',
    what: [
      'The bio link page is one public page with a client’s links, products and posts, for the Instagram bio.',
      'Bio link page ek public page hai jisme client ke links, products aur posts hote hain, Instagram bio ke liye.',
    ],
    things: [
      ['Start with “New page”.', '“New page” se shuru karein.'],
      [
        'Add links, products and posts, and choose the look.',
        'Links, products aur posts jodein, aur look chunein.',
      ],
      ['See views and clicks of each page.', 'Har page ke views aur clicks dekhein.'],
    ],
  }),
  page({
    path: 'billing',
    nav: 'billing',
    name: 'Billing',
    words: 'billing plan payment invoice gst subscription bill|बिल|बिलिंग|इनवॉइस|जीएसटी',
    what: [
      'Billing shows your Podo Social plan, GST invoices and this month’s AI cost. Owners and admins only.',
      'Billing mein aapka Podo Social plan, GST invoices aur is mahine ka AI kharcha hai. Sirf owner aur admin ke liye.',
    ],
    things: [
      ['See your plan and the other plans.', 'Apna plan aur doosre plans dekhein.'],
      ['Save your GSTIN for the next invoice.', 'Agle invoice ke liye apna GSTIN save karein.'],
      ['See the AI cost per client.', 'Har client ka AI kharcha dekhein.'],
    ],
  }),
  page({
    path: 'api',
    nav: 'api',
    name: 'API keys',
    words: 'api key developer integration software token|एपीआई',
    what: [
      'API keys let other software use Podo Social. Owners and admins only, with the Agency Pro plan.',
      'API keys se doosra software Podo Social use karta hai. Sirf owner aur admin ke liye, Agency Pro plan mein.',
    ],
    things: [
      [
        'Give the key a name and press “Create key”.',
        'Key ko naam dein aur “Create key” dabayein.',
      ],
      [
        'Copy it at once. It is shown only one time.',
        'Turant copy karein. Yeh ek hi baar dikhti hai.',
      ],
      ['Stop a key with “Revoke”.', '“Revoke” se key band karein.'],
    ],
  }),
  page({
    path: 'settings',
    nav: 'settings',
    name: 'Settings',
    words: 'settings setting tags templates signature preferences|सेटिंग|सेटिंग्स',
    what: [
      'Settings keeps post templates, signatures, tags and hashtag groups.',
      'Settings mein post templates, signatures, tags aur hashtag groups rehte hain.',
    ],
    things: [
      [
        'Save hashtags once under “Hashtags”, then use them in any post.',
        'Hashtags ek baar “Hashtags” mein save karein, phir har post mein use karein.',
      ],
      [
        'Add a fixed ending for posts under “Signatures”.',
        'Post ke end mein aane wala text “Signatures” mein likhein.',
      ],
      ['Admins open “Team & access” from here.', 'Admin yahin se “Team & access” kholte hain.'],
    ],
  }),
];
