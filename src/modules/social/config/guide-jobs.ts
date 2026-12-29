import type { GuideEntry } from '../types/guide';
import { SOCIAL_BASE_PATH } from './navigation';

/** English, Hinglish. Words in “…” stand on the screen like that. */
type Pair = readonly [en: string, hi: string];

interface JobInput {
  id: string;
  nav: string;
  /** The part behind /dashboard/social/, or a whole path. */
  path: string;
  place?: string;
  adminOnly?: boolean;
  title: Pair;
  words: string;
  answer: Pair;
  steps: readonly Pair[];
}

function job({ path, title, answer, steps, ...rest }: JobInput): GuideEntry {
  return {
    ...rest,
    href: path.startsWith('/') ? path : `${SOCIAL_BASE_PATH}/${path}`,
    title: { en: title[0], hi: title[1] },
    answer: { en: answer[0], hi: answer[1] },
    steps: { en: steps.map(([en]) => en), hi: steps.map(([, hi]) => hi) },
  };
}

const PICK_CLIENT: Pair = [
  'Pick one client at the top of the page.',
  'Page ke upar se ek client chunein.',
];
const OPEN_CREATE: Pair = [
  'Open the Calendar and press “Create post”.',
  'Calendar kholein aur “Create post” dabayein.',
];

const POSTS: readonly GuideEntry[] = [
  job({
    id: 'schedule-post',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I schedule a post?', 'Post schedule kaise karein?'],
    words:
      'schedule post|post lagana|post daalna|post baad mein jaye|time set|plan post|post banana|new post|create post|publish post|पोस्ट शेड्यूल|पोस्ट डालना|पोस्ट बनाना',
    answer: [
      'You make the post in the Calendar and pick its day and time.',
      'Post Calendar mein banta hai, wahin din aur time chunte hain.',
    ],
    steps: [
      OPEN_CREATE,
      [
        'Pick the channels, write the text and add a photo or video.',
        'Channels chunein, text likhein aur photo ya video daalein.',
      ],
      ['Set the date and time.', 'Date aur time set karein.'],
      [
        'Press “Add to Calendar”. If the client approves posts, the button says “Send to client for approval”.',
        '“Add to Calendar” dabayein. Agar client approve karta hai to button par “Send to client for approval” likha hoga.',
      ],
    ],
  }),
  job({
    id: 'post-now',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I post right now?', 'Post abhi turant kaise karein?'],
    words: 'post now|abhi post|turant post|immediately publish|live karna|अभी पोस्ट|तुरंत',
    answer: [
      'Make the post in the Calendar and press “Post now”.',
      'Calendar mein post banayein aur “Post now” dabayein.',
    ],
    steps: [
      OPEN_CREATE,
      [
        'Pick the channels, write the text and add a photo or video.',
        'Channels chunein, text likhein aur photo ya video daalein.',
      ],
      [
        'Press “Post now”. It needs the “Schedule / publish” right.',
        '“Post now” dabayein. Iske liye “Schedule / publish” right chahiye.',
      ],
      [
        'If the client approves posts first, this button is not there.',
        'Agar pehle client approve karta hai to yeh button nahi dikhta.',
      ],
    ],
  }),
  job({
    id: 'find-drafts',
    nav: 'calendar',
    path: 'calendar?view=list',
    place: 'Calendar list',
    title: ['Where are my drafts?', 'Mere drafts kahan hain?'],
    words:
      'drafts|saved post|save kiya hua post|adhura post|unfinished|draft kaha gaya|ड्राफ्ट|सेव पोस्ट',
    answer: [
      'Drafts are in the Calendar, in the “List” view.',
      'Drafts Calendar ke “List” view mein milte hain.',
    ],
    steps: [
      ['Open the Calendar and press “List”.', 'Calendar kholein aur “List” dabayein.'],
      ['Press “Drafts”.', '“Drafts” dabayein.'],
      [
        'Open a draft with “Edit” to go on with it.',
        '“Edit” se draft kholkar kaam aage badhayein.',
      ],
    ],
  }),
  job({
    id: 'change-post',
    nav: 'calendar',
    path: 'calendar',
    title: [
      'How do I change or move a planned post?',
      'Schedule kiya post kaise badlein ya aage karein?',
    ],
    words:
      'edit post|change post|move post|reschedule|time badalna|date badalna|delete post|post hatana|पोस्ट बदलना|पोस्ट हटाना|एडिट',
    answer: [
      'Open the post in the Calendar, change it and save it.',
      'Calendar mein post kholein, badlein aur save karein.',
    ],
    steps: [
      ['Press the post in the Calendar.', 'Calendar mein post par dabayein.'],
      ['Change the text, the picture or the time.', 'Text, picture ya time badlein.'],
      ['Press “Update”.', '“Update” dabayein.'],
      [
        'On a computer you can also drag it to another day.',
        'Computer par post ko kheench kar doosre din par bhi rakh sakte hain.',
      ],
    ],
  }),
  job({
    id: 'failed-post',
    nav: 'calendar',
    path: 'calendar?view=list',
    place: 'Calendar list',
    title: ['Why did my post fail?', 'Mera post fail kyun hua?'],
    words:
      'failed post|post nahi gaya|post not published|error|retry|post nahi hua|post publish nahi hua|पोस्ट फेल|पोस्ट नहीं गया',
    answer: [
      'The Calendar list shows the failed posts and the reason.',
      'Calendar ki list mein failed posts aur unki wajah dikhti hai.',
    ],
    steps: [
      [
        'Open the Calendar, press “List”, then “Failed”.',
        'Calendar kholein, “List” dabayein, phir “Failed”.',
      ],
      ['Read the reason under the post.', 'Post ke neeche wajah padhein.'],
      [
        'If the account needs it, reconnect it under “Connect accounts”.',
        'Zaroorat ho to “Connect accounts” mein account reconnect karein.',
      ],
      ['Press “Try again” on the post.', 'Post par “Try again” dabayein.'],
    ],
  }),
  job({
    id: 'repeat-post',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I repeat a post every week?', 'Post ko har hafte repeat kaise karein?'],
    words:
      'repeat post|recurring|har hafte|har mahine|roz post|daily weekly post|baar baar|दोहराना|हर हफ्ते',
    answer: [
      'The post editor has a repeat button for every day, week or month.',
      'Post editor mein har din, hafte ya mahine repeat karne ka button hai.',
    ],
    steps: [
      OPEN_CREATE,
      ['Press “Repeat Post Every…”.', '“Repeat Post Every…” dabayein.'],
      [
        'Choose every day, week or month, and until when.',
        'Har din, hafta ya mahina chunein, aur kab tak.',
      ],
      ['Set the first date and save the post.', 'Pehli date set karein aur post save karein.'],
    ],
  }),
  job({
    id: 'send-for-approval',
    nav: 'calendar',
    path: 'calendar?view=list',
    place: 'Calendar list',
    title: [
      'How do I send posts to the client for approval?',
      'Client ko approval ke liye posts kaise bhejein?',
    ],
    words:
      'approval|approve|send to client|client ko bhejna|client se pass karwana|client review|manzoori|month approval|क्लाइंट को भेजना|अप्रूवल|मंजूरी',
    answer: [
      'You can send one post, ticked posts or a whole month to the client.',
      'Aap ek post, tick kiye hue posts ya poora mahina client ko bhej sakte hain.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open the Calendar and press “List”, then “Drafts”.',
        'Calendar kholein, “List” dabayein, phir “Drafts”.',
      ],
      [
        'Press “Send to client” on a post, or tick posts to send them together.',
        'Post par “Send to client” dabayein, ya posts tick karke saath bhejein.',
      ],
      [
        'Find the answers under “With client” and “Change asked”.',
        'Jawab “With client” aur “Change asked” mein dekhein.',
      ],
    ],
  }),
  job({
    id: 'client-approves',
    nav: 'clients',
    path: 'clients',
    title: [
      'How do I make the client approve every post first?',
      'Har post pehle client approve kare, yeh kaise on karein?',
    ],
    words:
      'client approval on|approval setting|client approves posts|bina approval post na jaye|approval compulsory',
    answer: [
      'An owner or admin turns it on for each client under “Portal control”.',
      'Owner ya admin har client ke “Portal control” mein ise on karte hain.',
    ],
    steps: [
      [
        'Open Clients and press “Portal control” on the client.',
        'Clients kholein aur client par “Portal control” dabayein.',
      ],
      [
        'Turn on “Client approves posts before they go out”.',
        '“Client approves posts before they go out” on karein.',
      ],
      [
        'The client needs a portal login for this.',
        'Iske liye client ka portal login hona chahiye.',
      ],
    ],
  }),
  job({
    id: 'upload-reel',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I upload a reel?', 'Reel kaise upload karein?'],
    words:
      'reel upload|reel daalna|reel post|video post|story upload|reels lagana|रील अपलोड|रील डालना|वीडियो पोस्ट|स्टोरी',
    answer: [
      'Add the video to a post and choose “Reel” under it.',
      'Post mein video daalein aur uske neeche “Reel” chunein.',
    ],
    steps: [
      OPEN_CREATE,
      [
        'Pick the channel, then press “Upload” and choose the video.',
        'Channel chunein, phir “Upload” dabakar video chunein.',
      ],
      [
        'Choose “Reel” under the video. “Story” is there too.',
        'Video ke neeche “Reel” chunein. “Story” bhi wahin hai.',
      ],
      [
        'Write the caption, set the time and save.',
        'Caption likhein, time set karein aur save karein.',
      ],
    ],
  }),
  job({
    id: 'music-subtitles',
    nav: 'calendar',
    path: 'calendar',
    title: [
      'How do I add music or subtitles to a video?',
      'Video mein music ya subtitles kaise lagayein?',
    ],
    words:
      'music|song|gaana|gana|audio|subtitles|captions on video|subtitle|reel subtitles|reel me gaana|awaaz|trending sound|म्यूजिक|गाना|सबटाइटल',
    answer: [
      'A video in a post has a “Music & subtitles” button.',
      'Post ke video ke neeche “Music & subtitles” button hota hai.',
    ],
    steps: [
      [
        'Make a post in the Calendar and add the video.',
        'Calendar mein post banayein aur video daalein.',
      ],
      [
        'Press “Music & subtitles” under the video.',
        'Video ke neeche “Music & subtitles” dabayein.',
      ],
      [
        'Make the subtitles or add a music file, then press “Put it on the video”.',
        'Subtitles banayein ya music file daalein, phir “Put it on the video” dabayein.',
      ],
      [
        'A sound from Instagram is in the Instagram options of the post.',
        'Instagram ka sound post ke Instagram options mein milta hai.',
      ],
    ],
  }),
  job({
    id: 'caption-ai',
    nav: 'calendar',
    path: 'calendar',
    title: ['Can the AI write my caption?', 'AI se caption kaise likhwayein?'],
    words:
      'caption|ai caption|hashtag suggestion|caption likhna|text likhna|ai draft|write with ai|कैप्शन|कैप्शन लिखना|हैशटैग',
    answer: [
      'Yes. The post editor can draft a caption and suggest hashtags.',
      'Haan. Post editor caption likh sakta hai aur hashtags bata sakta hai.',
    ],
    steps: [
      OPEN_CREATE,
      [
        'Press “AI draft idea”, write the topic and press “Generate into post”.',
        '“AI draft idea” dabayein, topic likhein aur “Generate into post” dabayein.',
      ],
      [
        'Open “Caption, keywords and hashtag suggestions” to improve a text.',
        'Text behtar karne ke liye “Caption, keywords and hashtag suggestions” kholein.',
      ],
      [
        'Read it before you use it. The client needs an AI key for this.',
        'Use karne se pehle padhein. Iske liye client ki AI key chahiye.',
      ],
    ],
  }),
  job({
    id: 'import-csv',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I add many posts at once?', 'Ek saath bahut saare posts kaise daalein?'],
    words:
      'bulk posts|csv import|excel|sheet se post|many posts|bulk upload|ek saath|एक साथ पोस्ट|एक्सेल',
    answer: [
      'The Calendar can read posts from a CSV file.',
      'Calendar CSV file se posts le sakta hai.',
    ],
    steps: [
      ['Open the Calendar and press “Import CSV”.', 'Calendar kholein aur “Import CSV” dabayein.'],
      [
        'Press “Download template” and fill it in. Excel can save as CSV.',
        '“Download template” dabakar bharein. Excel se CSV save ho jaati hai.',
      ],
      ['Press “Upload CSV” and check the rows.', '“Upload CSV” dabayein aur rows check karein.'],
      [
        'Import them as drafts or as planned posts.',
        'Drafts ya scheduled posts ki tarah import karein.',
      ],
    ],
  }),
  job({
    id: 'best-time',
    nav: 'analytics',
    path: 'analytics?tab=publishing',
    title: ['What is the best time to post?', 'Post karne ka best time kya hai?'],
    words: 'best time|sahi time|kab post karna|kis time|posting time|सही समय|कब पोस्ट करें',
    answer: [
      'It is worked out from how your earlier posts did.',
      'Yeh aapke purane posts ke results se nikalta hai.',
    ],
    steps: [
      [
        'Open “Instagram & Facebook” and pick a channel.',
        '“Instagram & Facebook” kholein aur channel chunein.',
      ],
      ['Look at “Best time to post”.', '“Best time to post” dekhein.'],
      [
        'The post editor also offers it as “Suggested”.',
        'Post editor mein bhi yeh “Suggested” ke naam se aata hai.',
      ],
    ],
  }),
  job({
    id: 'documents',
    nav: 'calendar',
    path: 'calendar',
    title: ['How do I send a PDF to the client?', 'Client ko PDF kaise bhejein?'],
    words:
      'pdf|document|brochure|plan bhejna|client document approval|file bhejna|पीडीएफ भेजना|दस्तावेज',
    answer: [
      'Documents in the Calendar are for PDFs that the client reads and approves.',
      'Calendar ke Documents mein woh PDF jaate hain jo client padhta aur approve karta hai.',
    ],
    steps: [
      PICK_CLIENT,
      ['Open the Calendar and press “Documents”.', 'Calendar kholein aur “Documents” dabayein.'],
      [
        'Press “Add PDFs” and give each one a title.',
        '“Add PDFs” dabayein aur har PDF ko title dein.',
      ],
      ['Press “Send to client”.', '“Send to client” dabayein.'],
    ],
  }),
];

const SETUP: readonly GuideEntry[] = [
  job({
    id: 'connect-instagram',
    nav: 'channels',
    path: 'channels',
    title: [
      'How do I connect Instagram or Facebook?',
      'Instagram ya Facebook kaise connect karein?',
    ],
    words:
      'connect instagram|connect facebook|insta jodna|add channel|account add|youtube connect|linkedin connect|pinterest connect|link instagram|इंस्टाग्राम जोड़ना|इंस्टा कनेक्ट|फेसबुक जोड़ना',
    answer: [
      'An owner or admin connects accounts under “Connect accounts”.',
      'Owner ya admin “Connect accounts” se account jodte hain.',
    ],
    steps: [
      [
        'Pick the client at the top, then open “Connect accounts”.',
        'Upar se client chunein, phir “Connect accounts” kholein.',
      ],
      [
        'Press “Add channel” and pick the platform.',
        '“Add channel” dabayein aur platform chunein.',
      ],
      [
        'Sign in there and allow access. Then you come back here.',
        'Wahan sign in karke access dein. Phir aap yahan wapas aa jaate hain.',
      ],
    ],
  }),
  job({
    id: 'platforms',
    nav: 'channels',
    path: 'channels',
    title: ['Which platforms can I connect?', 'Kaun se platforms connect ho sakte hain?'],
    words:
      'platforms|twitter|x|tiktok|threads|linkedin|youtube|pinterest|google business|gmb|telegram|supported platforms|ट्विटर|यूट्यूब|लिंक्डइन',
    answer: [
      'Facebook, Instagram, Threads, LinkedIn, YouTube, Pinterest, Google Business and WhatsApp. Not X or TikTok.',
      'Facebook, Instagram, Threads, LinkedIn, YouTube, Pinterest, Google Business aur WhatsApp. X aur TikTok nahi.',
    ],
    steps: [
      [
        'An owner or admin sees the list with “Add channel” under “Connect accounts”.',
        'Owner ya admin “Connect accounts” mein “Add channel” se list dekhte hain.',
      ],
      ['WhatsApp is connected on its own page.', 'WhatsApp apne alag page par judta hai.'],
    ],
  }),
  job({
    id: 'reconnect-account',
    nav: 'channels',
    path: 'channels',
    title: [
      'An account says “Reconnect needed”. What now?',
      'Account par “Reconnect needed” aa raha hai, kya karein?',
    ],
    words:
      'reconnect|expired|disconnected|token expire|account hat gaya|instagram band|login again|dobara jodna|दोबारा जोड़ना|कनेक्शन टूट गया',
    answer: [
      'The access has ended. An owner or admin signs in to that account once more.',
      'Access khatam ho gaya hai. Owner ya admin us account mein ek baar phir sign in karte hain.',
    ],
    steps: [
      ['Open “Connect accounts”.', '“Connect accounts” kholein.'],
      ['Press “Reconnect” on that account.', 'Us account par “Reconnect” dabayein.'],
      [
        'Sign in with the same account and allow everything it asks for.',
        'Usi account se sign in karein aur jo maange woh sab allow karein.',
      ],
    ],
  }),
  job({
    id: 'add-client',
    nav: 'clients',
    path: 'clients',
    title: ['How do I add a new client?', 'Naya client kaise add karein?'],
    words:
      'add client|new client|naya client|client banana|brand add|client jodna|नया क्लाइंट|क्लाइंट जोड़ना',
    answer: [
      'An owner or admin adds clients on the Clients page.',
      'Owner ya admin Clients page par naya client jodte hain.',
    ],
    steps: [
      ['Open Clients and press “Add Client”.', 'Clients kholein aur “Add Client” dabayein.'],
      ['Write the name and choose the type of client.', 'Naam likhein aur client ka type chunein.'],
      [
        'Tick its channels and ad accounts, if they are connected.',
        'Uske channels aur ad accounts tick karein, agar jude hue hain.',
      ],
      ['Press “Create Client”.', '“Create Client” dabayein.'],
    ],
  }),
  job({
    id: 'client-login',
    nav: 'clients',
    path: 'clients',
    title: ['How do I give a client a login?', 'Client ko login kaise dein?'],
    words:
      'client login|client portal|client password|portal access|magic link|client ko id dena|portal link|client ka password|क्लाइंट लॉगिन|क्लाइंट पोर्टल|पासवर्ड',
    answer: [
      'You make the login on the Clients page, under “Portal access”.',
      'Login Clients page par “Portal access” mein banta hai.',
    ],
    steps: [
      [
        'Open Clients and press “Portal access” on the client.',
        'Clients kholein aur client par “Portal access” dabayein.',
      ],
      [
        'Write the name and email, then press “Add login”.',
        'Naam aur email likhein, phir “Add login” dabayein.',
      ],
      [
        'Press “Send set-password link”. The client sets the password.',
        '“Send set-password link” dabayein. Password client khud banata hai.',
      ],
    ],
  }),
  job({
    id: 'portal-tabs',
    nav: 'clients',
    path: 'clients',
    title: ['How do I choose what the client sees?', 'Client ko kya dikhe, yeh kaise chunein?'],
    words:
      'portal control|portal tabs|client ko kya dikhega|hide from client|client se chhupana|ad spend hide|client permission',
    answer: [
      '“Portal control” sets the tabs, the rights and the reminders of one client.',
      '“Portal control” mein ek client ke tabs, rights aur reminders set hote hain.',
    ],
    steps: [
      [
        'Open Clients and press “Portal control” on the client.',
        'Clients kholein aur client par “Portal control” dabayein.',
      ],
      [
        'Set each tab to “Hidden”, “View only” or “Can act”.',
        'Har tab ko “Hidden”, “View only” ya “Can act” karein.',
      ],
      [
        'Press “Open as client” to see it as the client does.',
        '“Open as client” dabakar client ki tarah dekhein.',
      ],
    ],
  }),
  job({
    id: 'invite-member',
    nav: 'settings',
    path: '/dashboard/team',
    place: 'Team & access',
    adminOnly: true,
    title: ['How do I invite a team member?', 'Team member ko invite kaise karein?'],
    words:
      'invite|team member|add employee|staff add|new user|team add|teammate|employee jodna|टीम मेंबर|कर्मचारी जोड़ना|इनवाइट',
    answer: [
      'You make an invite link and send it to the person.',
      'Aap ek invite link banakar us person ko bhejte hain.',
    ],
    steps: [
      [
        'Open Settings and press “Team & access”.',
        'Settings kholein aur “Team & access” dabayein.',
      ],
      [
        'Write the email, choose Member or Admin, and tick the clients.',
        'Email likhein, Member ya Admin chunein, aur clients tick karein.',
      ],
      [
        'Press “Generate invite link” and copy it.',
        '“Generate invite link” dabayein aur copy karein.',
      ],
      [
        'Send it to them. It works once and ends after 72 hours.',
        'Unhe bhejein. Link ek baar chalta hai aur 72 ghante baad band ho jaata hai.',
      ],
    ],
  }),
  job({
    id: 'member-rights',
    nav: 'settings',
    path: '/dashboard/team',
    place: 'Team & access',
    adminOnly: true,
    title: ['How do I change what a team member may do?', 'Team member ke rights kaise badlein?'],
    words:
      'rights|permission|access|member ko client dena|role change|publish right|team access|member button nahi dikh raha|अधिकार|परमिशन|एक्सेस',
    answer: [
      'Rights are set per member and per client under “Team & access”.',
      'Rights har member aur har client ke liye “Team & access” mein set hote hain.',
    ],
    steps: [
      [
        'Open Settings and press “Team & access”.',
        'Settings kholein aur “Team & access” dabayein.',
      ],
      ['Press “Edit” on the person.', 'Person par “Edit” dabayein.'],
      [
        'Tick the clients and rights, such as “Draft posts” or “Schedule / publish”.',
        'Clients aur rights tick karein, jaise “Draft posts” ya “Schedule / publish”.',
      ],
      ['Press “Save access”.', '“Save access” dabayein.'],
    ],
  }),
  job({
    id: 'switch-client',
    nav: 'overview',
    path: 'overview',
    title: ['How do I switch to another client?', 'Doosre client par kaise jaayein?'],
    words:
      'switch client|change client|select client|dusra client|client badalna|pick client|client chunna|all clients|क्लाइंट बदलना|दूसरा क्लाइंट',
    answer: [
      'The client list is at the top of every page.',
      'Client ki list har page ke upar hai.',
    ],
    steps: [
      ['Press the client name at the top.', 'Upar client ke naam par dabayein.'],
      [
        'Pick the client. Every page now shows only that one.',
        'Client chunein. Ab har page par sirf wahi dikhega.',
      ],
      [
        'Owners and admins can also pick “All clients”.',
        'Owner aur admin “All clients” bhi chun sakte hain.',
      ],
    ],
  }),
  job({
    id: 'ai-key',
    nav: 'ai',
    path: 'ai',
    title: ['How do I add an AI key?', 'AI key kaise add karein?'],
    words:
      'ai key|api key ai|gemini key|chatgpt key|claude key|openai key|ai not working|ai band hai|ai nahi chal raha|एआई की|एआई नहीं चल रहा',
    answer: [
      'An owner or admin saves the key per client on the AI assistant page.',
      'Owner ya admin AI assistant page par har client ki key save karte hain.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open the AI assistant and go to “AI provider”.',
        'AI assistant kholein aur “AI provider” par jaayein.',
      ],
      [
        'Choose ChatGPT, Claude or Gemini and paste the key.',
        'ChatGPT, Claude ya Gemini chunein aur key paste karein.',
      ],
      ['Press “Test key”, then “Save”.', '“Test key” dabayein, phir “Save”.'],
    ],
  }),
  job({
    id: 'ai-cost',
    nav: 'billing',
    path: 'billing',
    title: [
      'How much does the AI cost, and what is the limit?',
      'AI ka kharcha kitna hai aur limit kya hai?',
    ],
    words:
      'ai cost|ai budget|ai kharcha|ai limit|budget khatam|ai usage|monthly ai budget|एआई खर्च|बजट',
    answer: [
      'Billing shows this month’s AI cost, the workspace limit and the cost per client.',
      'Billing mein is mahine ka AI kharcha, workspace ki limit aur har client ka kharcha dikhta hai.',
    ],
    steps: [
      ['Open Billing as an owner or admin.', 'Owner ya admin login se Billing kholein.'],
      ['Look at “AI usage (month to date)”.', '“AI usage (month to date)” dekhein.'],
      [
        'AI voice and video have their own monthly limit on the “AI video” page.',
        'AI voice aur video ki alag monthly limit “AI video” page par hai.',
      ],
    ],
  }),
  job({
    id: 'theme',
    nav: 'overview',
    path: 'overview',
    title: ['How do I change to light or dark mode?', 'Light ya dark mode kaise badlein?'],
    words:
      'theme|dark mode|light mode|colour|white screen|black screen|rang badalna|थीम|डार्क मोड|रंग',
    answer: [
      'The buttons “Light” and “Dark” are at the top of every page.',
      '“Light” aur “Dark” buttons har page ke upar hain.',
    ],
    steps: [
      ['Press “Light” or “Dark” at the top.', 'Upar “Light” ya “Dark” dabayein.'],
      ['This browser remembers it.', 'Yeh browser isse yaad rakhta hai.'],
    ],
  }),
  job({
    id: 'notifications',
    nav: 'overview',
    path: 'overview',
    title: ['Where do I see alerts?', 'Alerts ya notifications kahan dekhein?'],
    words: 'notification|notifications|alert|alerts|bell|ghanti|नोटिफिकेशन|घंटी',
    answer: [
      'The bell at the top of every page has your alerts.',
      'Har page ke upar ghanti mein aapke alerts hain.',
    ],
    steps: [
      ['Press the bell at the top.', 'Upar ghanti par dabayein.'],
      ['Press an alert to open what it is about.', 'Kisi alert par dabakar uski jagah kholein.'],
      ['Press “Mark all read” when you are done.', 'Dekh lene par “Mark all read” dabayein.'],
    ],
  }),
  job({
    id: 'log-out',
    nav: 'overview',
    path: 'overview',
    title: ['How do I log out?', 'Log out kaise karein?'],
    words: 'logout|sign out|signout|account se bahar|app band karna|लॉग आउट|लॉगआउट',
    answer: [
      'The log out button is the last one at the top right.',
      'Log out ka button upar right mein sabse aakhri hai.',
    ],
    steps: [
      [
        'Press the small door sign with the arrow at the top.',
        'Upar arrow wale chhote darwaze ke nishan par dabayein.',
      ],
    ],
  }),
  job({
    id: 'hashtags-signatures',
    nav: 'settings',
    path: 'settings?tab=hashtags',
    place: 'Settings: Hashtags',
    title: [
      'How do I save hashtags or a fixed ending?',
      'Hashtags ya post ka fixed ending kaise save karein?',
    ],
    words: 'hashtag group|save hashtags|signature|template|post ending|tags|हैशटैग सेव|टेम्पलेट',
    answer: [
      'Settings keeps hashtag groups, signatures and post templates for all posts.',
      'Settings mein hashtag groups, signatures aur post templates rehte hain.',
    ],
    steps: [
      [
        'Open Settings and press “Hashtags”, then “Add group”.',
        'Settings kholein, “Hashtags” dabayein, phir “Add group”.',
      ],
      [
        'For an ending, press “Signatures”, then “Add signature”.',
        'Ending ke liye “Signatures” dabayein, phir “Add signature”.',
      ],
      [
        'Both can then be picked in the post editor.',
        'Phir dono post editor mein chune ja sakte hain.',
      ],
    ],
  }),
  job({
    id: 'delete-client',
    nav: 'clients',
    path: 'clients',
    title: ['How do I delete a client?', 'Client ko kaise hatayein?'],
    words:
      'delete client|remove client|client hatana|client delete|client nikalna|client band ho gaya|client left|क्लाइंट हटाना|क्लाइंट डिलीट',
    answer: [
      'An owner or admin deletes a client on the Clients page. It cannot be undone there.',
      'Owner ya admin Clients page par client delete karte hain. Wahan yeh wapas nahi hota.',
    ],
    steps: [
      [
        'Open Clients, find the client and press “Delete”.',
        'Clients kholein, client dhoondhein aur “Delete” dabayein.',
      ],
      [
        'Read what goes: its portal logins stop, and what is kept about its creators is deleted.',
        'Padhein ki kya jaata hai: portal logins band, aur creators ka data delete.',
      ],
      [
        'Its accounts and ads stay in the workspace. Old posts are not wiped.',
        'Uske accounts aur ads workspace mein rehte hain. Purane posts nahi mitte.',
      ],
    ],
  }),
  job({
    id: 'remove-member',
    nav: 'settings',
    path: '/dashboard/team',
    place: 'Team & access',
    adminOnly: true,
    title: ['How do I remove a team member?', 'Team member ko kaise hatayein?'],
    words:
      'remove team member|delete member|team se nikalna|employee chala gaya|staff hatana|member hatana|employee left|टीम से हटाना|कर्मचारी हटाना',
    answer: [
      'There is no button to delete a person yet. You can take all clients away from a member.',
      'Kisi ko delete karne ka button abhi nahi hai. Aap member se sab clients le sakte hain.',
    ],
    steps: [
      [
        'Open Settings and press “Team & access”.',
        'Settings kholein aur “Team & access” dabayein.',
      ],
      ['Press “Edit” on the member.', 'Member par “Edit” dabayein.'],
      [
        'Untick every client and press “Save access”. The member then sees no client.',
        'Sab clients untick karein aur “Save access” dabayein. Phir member ko koi client nahi dikhta.',
      ],
      [
        'The login itself stays, and an admin cannot be limited here. Ask Podo Social support.',
        'Login rehta hai, aur admin ko yahan rok nahi sakte. Podo Social support se kahein.',
      ],
    ],
  }),
  job({
    id: 'own-password',
    nav: 'clients',
    path: 'clients',
    title: ['How do I change my own password?', 'Apna password kaise badlein?'],
    words:
      'my password|change password|own password|reset password|forgot password|password bhul|mera password|password badalna|password bhul gaya|password change|पासवर्ड बदलना|मेरा पासवर्ड',
    answer: [
      'The app has no page for this yet. You set your password once, with your invite link.',
      'App mein iska page abhi nahi hai. Password ek hi baar, invite link se banta hai.',
    ],
    steps: [
      [
        'For your own login, ask on the Support page of the Podo Social website.',
        'Apne login ke liye Podo Social website ke Support page par puchein.',
      ],
      [
        'For a client’s login, open Clients, press “Portal access”, then “Send set-password link”.',
        'Client ke login ke liye Clients mein “Portal access”, phir “Send set-password link” dabayein.',
      ],
    ],
  }),
  job({
    id: 'change-plan',
    nav: 'billing',
    path: 'billing',
    adminOnly: true,
    title: [
      'How do I change or pay for my plan?',
      'Apna plan kaise badlein ya payment kaise karein?',
    ],
    words:
      'plan change|upgrade|subscription|pay for podo social|plan badalna|plan lena|renew plan|cancel subscription|cancel plan|plan band karna|प्लान बदलना|सब्सक्रिप्शन',
    answer: [
      'An owner or admin picks the plan on the Billing page.',
      'Owner ya admin Billing page par plan chunte hain.',
    ],
    steps: [
      [
        'Open Billing and save your GST details first, if you have them.',
        'Billing kholein aur GST details hon to pehle save karein.',
      ],
      [
        'Press “Choose” on a plan and pay in the window that opens.',
        'Plan par “Choose” dabayein aur khulne wali window mein payment karein.',
      ],
      [
        'There is no button to end a plan. Ask Podo Social support for that.',
        'Plan band karne ka button nahi hai. Uske liye Podo Social support se kahein.',
      ],
    ],
  }),
  job({
    id: 'use-app',
    nav: 'overview',
    path: 'overview',
    title: ['How do I use Podo Social?', 'Podo Social kaise chalayein?'],
    words:
      'use this website|use the app|website chalana|app chalana|software chalana|how it works|getting started|start kaha se|shuru karna|sikhna|help tutorial|वेबसाइट चलाना|ऐप चलाना|शुरू करना',
    answer: [
      'Pick a client, connect its accounts, then make its posts in the Calendar.',
      'Client chunein, uske accounts jodein, phir Calendar mein posts banayein.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'An owner or admin connects its Instagram and Facebook under “Connect accounts”.',
        'Owner ya admin “Connect accounts” mein uska Instagram aur Facebook jodte hain.',
      ],
      OPEN_CREATE,
      [
        'For a tour of the pages, open this guide and press Show me around.',
        'Pages ka tour chahiye to yeh guide kholein aur Mujhe app dikhayein dabayein.',
      ],
    ],
  }),
];

const TALK: readonly GuideEntry[] = [
  job({
    id: 'inbox-reply',
    nav: 'inbox',
    path: 'inbox',
    title: ['How do I answer a comment or message?', 'Comment ya message ka jawab kaise dein?'],
    words:
      'reply comment|reply message|dm reply|jawab dena|comment reply|instagram message reply|answer customer|जवाब देना|कमेंट का जवाब|रिप्लाई',
    answer: [
      'All Instagram, Facebook and website chats are answered in the Inbox.',
      'Instagram, Facebook aur website ki sab chats ka jawab Inbox mein dete hain.',
    ],
    steps: [
      ['Open the Inbox and pick a chat.', 'Inbox kholein aur chat chunein.'],
      [
        'For a comment, choose “Reply publicly” or “Send DM”.',
        'Comment ho to “Reply publicly” ya “Send DM” chunein.',
      ],
      [
        'Write the answer, or press “Use AI draft” if there is one.',
        'Jawab likhein, ya AI draft ho to “Use AI draft” dabayein.',
      ],
      ['Press send.', 'Send dabayein.'],
    ],
  }),
  job({
    id: 'auto-reply',
    nav: 'inbox',
    path: 'inbox?tab=auto-replies',
    place: 'Inbox: Auto replies',
    title: ['How do I reply to comments automatically?', 'Comments par auto reply kaise lagayein?'],
    words:
      'auto reply|automatic reply|comment demo|keyword reply instagram|apne aap jawab|dm automation|ऑटो रिप्लाई|अपने आप जवाब',
    answer: [
      'An owner or admin adds a rule in the Inbox. It answers comments or messages with your words.',
      'Owner ya admin Inbox mein rule jodte hain. Woh aapke words wale comments ya messages ka jawab deta hai.',
    ],
    steps: [
      [
        'Pick one client, open the Inbox and press “Auto replies”.',
        'Ek client chunein, Inbox kholein aur “Auto replies” dabayein.',
      ],
      [
        'Press “Add rule”, then write the words and the answer.',
        '“Add rule” dabayein, phir words aur jawab likhein.',
      ],
      [
        'Test it under “Try it”. Nothing is sent there.',
        '“Try it” mein test karein. Wahan se kuch nahi jaata.',
      ],
      [
        'Press “Turn on”. From then on real people get the answers.',
        '“Turn on” dabayein. Uske baad asli logon ko jawab jaate hain.',
      ],
    ],
  }),
  job({
    id: 'saved-replies',
    nav: 'inbox',
    path: 'inbox?tab=saved-replies',
    place: 'Inbox: Saved replies',
    title: ['How do I save answers I use often?', 'Baar baar wale jawab kaise save karein?'],
    words: 'saved reply|quick reply|ready answer|canned|template reply|सेव रिप्लाई',
    answer: [
      'Write the answer once, then pick it in any chat.',
      'Jawab ek baar likhein, phir kisi bhi chat mein chunein.',
    ],
    steps: [
      ['Open the Inbox and press “Saved replies”.', 'Inbox kholein aur “Saved replies” dabayein.'],
      [
        'Press “New reply”, write a title and the text, and save.',
        '“New reply” dabayein, title aur text likhein, aur save karein.',
      ],
      ['In a chat, press “Saved” to use it.', 'Chat mein use karne ke liye “Saved” dabayein.'],
    ],
  }),
  job({
    id: 'website-chat',
    nav: 'inbox',
    path: 'inbox?tab=website-chat',
    place: 'Inbox: Website chat',
    title: ['How do I put a chat on a website?', 'Website par chat kaise lagayein?'],
    words: 'website chat|live chat|chat widget|site par chat|वेबसाइट चैट',
    answer: [
      'An admin adds the website in the Inbox and gets a key for it.',
      'Admin Inbox mein website jodte hain aur uski key milti hai.',
    ],
    steps: [
      [
        'Pick one client, open the Inbox and press “Website chat”.',
        'Ek client chunein, Inbox kholein aur “Website chat” dabayein.',
      ],
      ['Press “Add website” and write its address.', '“Add website” dabayein aur address likhein.'],
      [
        'Copy the key at once. It goes into the website’s server settings.',
        'Key turant copy karein. Yeh website ke server settings mein jaati hai.',
      ],
    ],
  }),
  job({
    id: 'whatsapp-connect',
    nav: 'whatsapp',
    path: 'whatsapp',
    title: ['How do I connect a WhatsApp number?', 'WhatsApp number kaise connect karein?'],
    words:
      'connect whatsapp|whatsapp number add|whatsapp jodna|whatsapp business number|व्हाट्सएप जोड़ना|नंबर जोड़ना',
    answer: [
      'An owner or admin connects a client’s WhatsApp Business number on the WhatsApp page.',
      'Owner ya admin client ka WhatsApp Business number WhatsApp page par jodte hain.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open WhatsApp and press “Connect WhatsApp”.',
        'WhatsApp kholein aur “Connect WhatsApp” dabayein.',
      ],
      ['Finish every step in Meta’s window.', 'Meta ki window mein har step poora karein.'],
    ],
  }),
  job({
    id: 'whatsapp-broadcast',
    nav: 'whatsapp',
    path: 'whatsapp',
    title: ['How do I send a WhatsApp broadcast?', 'WhatsApp broadcast kaise bhejein?'],
    words:
      'broadcast|bulk whatsapp|whatsapp campaign|sabko message|many people message|bulk message|marketing message|ब्रॉडकास्ट|सबको मैसेज',
    answer: [
      'You send an approved template to people who agreed to get messages.',
      'Approved template un logon ko jaata hai jinhone messages ke liye haan kaha hai.',
    ],
    steps: [
      ['Pick one client and open WhatsApp.', 'Ek client chunein aur WhatsApp kholein.'],
      [
        'Under “Broadcast an approved template”, write the template name and the numbers.',
        '“Broadcast an approved template” mein template ka naam aur numbers likhein.',
      ],
      [
        'Tick that the people agreed, then press “Estimate cost”.',
        'Tick karein ki logon ne haan kaha hai, phir “Estimate cost” dabayein.',
      ],
      [
        'Press “Confirm and send”. Meta charges for each message.',
        '“Confirm and send” dabayein. Meta har message ka charge leta hai.',
      ],
    ],
  }),
  job({
    id: 'whatsapp-new-leads',
    nav: 'whatsapp',
    path: 'whatsapp',
    title: [
      'How do new leads get a WhatsApp by themselves?',
      'Nayi leads ko WhatsApp apne aap kaise jaye?',
    ],
    words:
      'lead welcome message|auto whatsapp lead|new lead message|lead ko automatic|follow up message|लीड को मैसेज|फॉलो अप',
    answer: [
      '“Messages to new leads” on the WhatsApp page sends a template to each new form lead.',
      'WhatsApp page ka “Messages to new leads” har nayi form lead ko template bhejta hai.',
    ],
    steps: [
      ['Pick one client and open WhatsApp.', 'Ek client chunein aur WhatsApp kholein.'],
      [
        'Go to “Messages to new leads” and choose an approved template.',
        '“Messages to new leads” par jaayein aur approved template chunein.',
      ],
      [
        'Turn it on and press “Save”. Meta charges for each template.',
        'On karke “Save” dabayein. Meta har template ka charge leta hai.',
      ],
    ],
  }),
  job({
    id: 'whatsapp-keyword',
    nav: 'whatsapp',
    path: 'whatsapp',
    title: ['How do I set WhatsApp auto replies?', 'WhatsApp auto reply kaise lagayein?'],
    words:
      'whatsapp auto reply|whatsapp keyword|whatsapp automatic jawab|chatbot whatsapp|bot|व्हाट्सएप ऑटो रिप्लाई',
    answer: [
      '“Keyword auto-replies” answers a message that has your word in it.',
      '“Keyword auto-replies” aapke word wale message ka jawab deta hai.',
    ],
    steps: [
      ['Pick one client and open WhatsApp.', 'Ek client chunein aur WhatsApp kholein.'],
      [
        'Under “Keyword auto-replies”, press “Add rule”.',
        '“Keyword auto-replies” mein “Add rule” dabayein.',
      ],
      [
        'Write the word and the reply, then press “Create rule”.',
        'Word aur reply likhein, phir “Create rule” dabayein.',
      ],
      [
        'An owner or admin turns the replies on for this client.',
        'Owner ya admin is client ke liye replies on karte hain.',
      ],
    ],
  }),
  job({
    id: 'order-messages',
    nav: 'whatsapp',
    path: 'whatsapp',
    title: [
      'How do customers get WhatsApp order updates?',
      'Customers ko order ka WhatsApp kaise jaye?',
    ],
    words:
      'order message|order update whatsapp|abandoned cart|cart recovery|cod confirm|shipping message|order flow|ऑर्डर मैसेज|कार्ट',
    answer: [
      'Order flows send order and cart messages from the client’s Shopify store.',
      'Order flows client ke Shopify store se order aur cart ke messages bhejte hain.',
    ],
    steps: [
      [
        'Pick a client with a Shopify store and a WhatsApp number.',
        'Aisa client chunein jiska Shopify store aur WhatsApp number juda ho.',
      ],
      [
        'Open WhatsApp and go to “WhatsApp order flows”.',
        'WhatsApp kholein aur “WhatsApp order flows” par jaayein.',
      ],
      [
        'Press “Edit” on a flow, choose a template and save.',
        'Flow par “Edit” dabayein, template chunein aur save karein.',
      ],
      ['Turn the flow on.', 'Flow on karein.'],
    ],
  }),
  job({
    id: 'work-leads',
    nav: 'leads',
    path: 'leads',
    title: ['Where do I see and update leads?', 'Leads kahan dekhein aur update karein?'],
    words:
      'see leads|lead status|lead stage|lead update|leads kaha hai|leads dikhao|lead followup|लीड कहां|लीड देखना',
    answer: [
      'All leads from forms and ads are on the Leads page.',
      'Form aur ads ki sab leads Leads page par hain.',
    ],
    steps: [
      [
        'Open Leads and search by name, phone or email.',
        'Leads kholein aur naam, phone ya email se dhoondhein.',
      ],
      [
        'Set the stage: New, Contacted, Qualified, Won or Lost.',
        'Stage set karein: New, Contacted, Qualified, Won ya Lost.',
      ],
      [
        'Tick leads to send them a WhatsApp template.',
        'WhatsApp template bhejne ke liye leads tick karein.',
      ],
    ],
  }),
];

const NUMBERS: readonly GuideEntry[] = [
  job({
    id: 'ads-numbers',
    nav: 'meta-ads',
    path: 'ads?platform=meta',
    title: ['Where do I see how much the ads cost?', 'Ads ka kharcha kahan dekhein?'],
    words:
      'ad spend|ads data|ads numbers|ads kharcha|ads result|cost per lead|cpl|roas|ads performance|kitna paisa ads|ऐड का खर्च|विज्ञापन खर्च',
    answer: [
      'Meta Ads shows spend, results and cost per result for each campaign.',
      'Meta Ads mein har campaign ka kharcha, results aur cost per result dikhta hai.',
    ],
    steps: [
      [
        'Pick the client at the top and open Meta Ads or Google Ads.',
        'Upar se client chunein aur Meta Ads ya Google Ads kholein.',
      ],
      ['Choose the days.', 'Din chunein.'],
      [
        'Read “Amount spent”, “Results” and “Cost per result”.',
        '“Amount spent”, “Results” aur “Cost per result” dekhein.',
      ],
    ],
  }),
  job({
    id: 'pause-ad',
    nav: 'meta-ads',
    path: 'ads?platform=meta',
    title: [
      'How do I pause an ad or change its budget?',
      'Ad pause kaise karein ya budget kaise badlein?',
    ],
    words:
      'pause campaign|stop ad|ad band karna|ad rokna|ad chalu karna|turn on ad|budget badhana|budget kam karna|daily budget change|ऐड बंद|बजट बदलना',
    answer: [
      'An owner or admin does it on the ads page, and it changes the real ad account.',
      'Owner ya admin ads page par karte hain, aur asli ad account mein badlav hota hai.',
    ],
    steps: [
      [
        'Pick the client and open Meta Ads or Google Ads.',
        'Client chunein aur Meta Ads ya Google Ads kholein.',
      ],
      [
        'In Meta Ads, tick the campaign and press “Pause” or “Turn on”.',
        'Meta Ads mein campaign tick karein aur “Pause” ya “Turn on” dabayein.',
      ],
      [
        'For the budget, press “More”, then “Change daily budget”.',
        'Budget ke liye “More” dabayein, phir “Change daily budget”.',
      ],
      [
        'In Google Ads, the buttons are in the row of the campaign.',
        'Google Ads mein buttons campaign ki row mein hain.',
      ],
    ],
  }),
  job({
    id: 'connect-ads',
    nav: 'meta-ads',
    path: 'ads?platform=meta',
    title: ['How do I connect an ad account?', 'Ad account kaise connect karein?'],
    words:
      'connect ad account|meta ad account|google ads connect|ad account jodna|ads link|ऐड अकाउंट जोड़ना',
    answer: [
      'An admin connects the ad login, then gives the account to a client.',
      'Admin ad login jodte hain, phir account client ko dete hain.',
    ],
    steps: [
      [
        'Open Meta Ads and press “Connect ad account”.',
        'Meta Ads kholein aur “Connect ad account” dabayein.',
      ],
      [
        'For Google, open Google Ads and press “Connect Google Ads”.',
        'Google ke liye Google Ads kholein aur “Connect Google Ads” dabayein.',
      ],
      [
        'Open Clients, press “Edit links” and tick the account for the client.',
        'Clients kholein, “Edit links” dabayein aur client ke liye account tick karein.',
      ],
    ],
  }),
  job({
    id: 'daily-weekly-report',
    nav: 'growth-reports',
    path: 'growth?tab=reports',
    title: [
      'How do I make a daily, weekly or 15 day report?',
      'Daily, weekly ya 15 din ki report kaise banayein?',
    ],
    words:
      'daily report|weekly report|15 days report|fortnightly|roz ki report|hafte ki report|15 din ki report|report banana|रोज की रिपोर्ट|साप्ताहिक रिपोर्ट|15 दिन की रिपोर्ट',
    answer: [
      'Growth reports makes them from the saved numbers of one client.',
      'Growth reports ek client ke saved numbers se yeh reports banata hai.',
    ],
    steps: [
      ['Pick one client and open Growth reports.', 'Ek client chunein aur Growth reports kholein.'],
      ['Choose “Daily”, “Weekly” or “15 days”.', '“Daily”, “Weekly” ya “15 days” chunein.'],
      ['Make the report, read it and correct it.', 'Report banayein, padhein aur theek karein.'],
      [
        'Press “Approve” or “Copy text”. A daily or weekly report is not sent by itself.',
        '“Approve” ya “Copy text” dabayein. Daily ya weekly report apne aap nahi jaati.',
      ],
    ],
  }),
  job({
    id: 'monthly-pdf',
    nav: 'reports',
    path: 'reports',
    title: [
      'How do I send the monthly report to a client?',
      'Client ko monthly report kaise bhejein?',
    ],
    words:
      'monthly report|pdf report|report download|download report|month end report|client ko report bhejna|mahine ki report|महीने की रिपोर्ट|रिपोर्ट भेजना',
    answer: [
      'The report of last month is made on the 1st and waits under Client reports.',
      'Pichhle mahine ki report 1 tareekh ko banti hai aur Client reports mein rukti hai.',
    ],
    steps: [
      [
        'Open Client reports, or make one with “Generate PDF report”.',
        'Client reports kholein, ya “Generate PDF report” se banayein.',
      ],
      ['Read it with “Download PDF”.', '“Download PDF” se padhein.'],
      [
        'An owner or admin presses “Send to client”.',
        'Owner ya admin “Send to client” dabate hain.',
      ],
    ],
  }),
  job({
    id: 'shopify-connect',
    nav: 'growth',
    path: 'growth?tab=settings',
    place: 'Growth desk: Setup',
    title: ['How do I connect a Shopify store?', 'Shopify store kaise connect karein?'],
    words:
      'shopify connect|store connect|shopify jodna|shopify app|online store link|शॉपिफाई जोड़ना|स्टोर कनेक्ट',
    answer: [
      'The store is connected in the Growth desk, under “Setup”.',
      'Store Growth desk ke “Setup” mein judta hai.',
    ],
    steps: [
      [
        'Pick the client and open “Setup” in the Growth desk.',
        'Client chunein aur Growth desk mein “Setup” kholein.',
      ],
      [
        'Under “Shopify store”, press “Open the guide” and make the app in Shopify.',
        '“Shopify store” mein “Open the guide” dabayein aur Shopify mein app banayein.',
      ],
      ['Paste the app details and connect.', 'App ki details paste karke connect karein.'],
    ],
  }),
  job({
    id: 'connect-ga4',
    nav: 'growth',
    path: 'growth?tab=settings',
    place: 'Growth desk: Setup',
    title: ['How do I connect Google Analytics?', 'Google Analytics kaise connect karein?'],
    words:
      'google analytics connect|ga4 connect|website tracking|website numbers nahi dikh rahe|गूगल एनालिटिक्स',
    answer: [
      'An admin connects it once, then you pick the property of each client.',
      'Admin ek baar connect karte hain, phir har client ki property chunte hain.',
    ],
    steps: [
      [
        'Pick the client and open “Setup” in the Growth desk.',
        'Client chunein aur Growth desk mein “Setup” kholein.',
      ],
      [
        'Under “Google Analytics (GA4)”, press “Connect Google Analytics”.',
        '“Google Analytics (GA4)” mein “Connect Google Analytics” dabayein.',
      ],
      [
        'Choose the property and press “Use this property”.',
        'Property chunein aur “Use this property” dabayein.',
      ],
    ],
  }),
];

const IDEAS: readonly GuideEntry[] = [
  job({
    id: 'client-data',
    nav: 'research',
    path: 'research?tab=data',
    place: 'Research: Client data',
    title: ['Where do I add a client’s data?', 'Client ka data kahan daalein?'],
    words:
      'client data|add client data|client ki jaankari|brand info|price list|client notes|client file upload|brand book|past data|data daalna|क्लाइंट का डेटा|डेटा डालना|जानकारी डालना',
    answer: [
      'On the Research page, in the tab “1. Client data”: notes, web links and files.',
      'Research page ke tab “1. Client data” mein: notes, web links aur files.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open Research and press “1. Client data”.',
        'Research kholein aur “1. Client data” dabayein.',
      ],
      [
        'Press “Write a note”, “Add a link” or “Choose a file”.',
        '“Write a note”, “Add a link” ya “Choose a file” dabayein.',
      ],
      [
        'The report and the calendar ideas read it. Do not add passwords.',
        'Report aur calendar ideas ise padhte hain. Password mat daalein.',
      ],
    ],
  }),
  job({
    id: 'reel-like-this',
    nav: 'research',
    path: 'research?tab=reels',
    place: 'Research: Reels',
    title: ['How do I make a reel like one I saw?', 'Kisi reel jaisi apni reel kaise banayein?'],
    words:
      'reel like this|similar reel|aisi reel|reel jaisi|jaisi reel banana|same reel|reel copy|reel ka script|reel idea se reel|ऐसी रील|रील जैसी|रील बनाना',
    answer: [
      'Research takes the reel apart and writes your own version of it.',
      'Research us reel ko shot by shot samjhata hai aur aapka apna version likhta hai.',
    ],
    steps: [
      [
        'Pick one client, open Research and press “3. Reels”.',
        'Ek client chunein, Research kholein aur “3. Reels” dabayein.',
      ],
      [
        'Add the reel as a video file or by its link, then press “Take it apart”.',
        'Reel ki video file ya link daalein, phir “Take it apart” dabayein.',
      ],
      [
        'Press “Make our own version”. The cost is shown before you press.',
        '“Make our own version” dabayein. Kharcha dabane se pehle dikhta hai.',
      ],
      [
        'Film it and press “Save as draft” to have it in the calendar.',
        'Shoot karein, aur calendar mein rakhne ke liye “Save as draft” dabayein.',
      ],
    ],
  }),
  job({
    id: 'add-competitor',
    nav: 'research',
    path: 'research?tab=competitors',
    place: 'Research: Competitors',
    title: ['Where do I add a competitor?', 'Competitor kahan add karein?'],
    words:
      'add competitor|competitor track|competitor jodna|compitetor|rival add|dusre brand ko dekhna|कॉम्पिटिटर जोड़ना|प्रतियोगी जोड़ना',
    answer: [
      'You add competitors on the Research page, in the tab “2. Competitors”.',
      'Competitor Research page ke tab “2. Competitors” mein jodte hain.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open Research and press “2. Competitors”.',
        'Research kholein aur “2. Competitors” dabayein.',
      ],
      [
        'Write the Instagram name or the website and press “Add”.',
        'Instagram name ya website likhein aur “Add” dabayein.',
      ],
      [
        'You can also add one under “Instagram & Facebook”, “Audience & Competitors”.',
        '“Instagram & Facebook” ke “Audience & Competitors” mein bhi jod sakte hain.',
      ],
    ],
  }),
  job({
    id: 'follow-reels',
    nav: 'trends',
    path: 'trends',
    title: [
      'How do I follow the reels of another account?',
      'Kisi account ki reels follow kaise karein?',
    ],
    words:
      'follow account|trending reels|reels ideas|viral reels|dusre ki reels|instagram trends|ट्रेंडिंग रील|वायरल रील|रील आइडिया',
    answer: [
      'Trends reads the reels of accounts you follow once a day and shows the best.',
      'Trends roz ek baar un accounts ki reels padhta hai aur sabse achhi dikhata hai.',
    ],
    steps: [
      [
        'Pick one client, open Trends and press “Instagram reels”.',
        'Ek client chunein, Trends kholein aur “Instagram reels” dabayein.',
      ],
      [
        'Write the Instagram name and press “Follow”.',
        'Instagram name likhein aur “Follow” dabayein.',
      ],
      [
        'Press “Make our own version” under a reel you like.',
        'Jo reel pasand aaye uske neeche “Make our own version” dabayein.',
      ],
    ],
  }),
  job({
    id: 'use-ai-team',
    nav: 'ai-team',
    path: 'ai-team',
    title: ['How do I use the AI team?', 'AI team kaise use karein?'],
    words:
      'use ai team|ai team steps|ai se poora month|carousel banana|ai carousel|make posts with ai|planner|एआई से पोस्ट|कैरोसेल',
    answer: [
      'You go through its roles from top to bottom and decide after each one.',
      'Upar se neeche har role ka kaam karwayein aur har ek ke baad faisla lein.',
    ],
    steps: [
      [
        'Pick a client. An admin switches the team on.',
        'Client chunein. Admin team on karte hain.',
      ],
      [
        'Press “Start research”, then “Plan the month”.',
        '“Start research” dabayein, phir “Plan the month”.',
      ],
      [
        'Let the maker make the posts and the reviewer check them.',
        'Maker se posts banwayein aur reviewer se check karwayein.',
      ],
      [
        'Put the good ones in the calendar with “Use in the post”.',
        'Achhe posts ko “Use in the post” se calendar mein daalein.',
      ],
    ],
  }),
  job({
    id: 'weekly-plan',
    nav: 'ai',
    path: 'ai',
    title: ['Can the AI plan next week’s posts?', 'AI se agle hafte ka plan kaise banwayein?'],
    words:
      'weekly plan|week plan|agle hafte ka plan|content plan ai|next week|हफ्ते का प्लान|अगले हफ्ते',
    answer: [
      'Yes. “Weekly plan” drafts the days of next week that have no post yet.',
      'Haan. “Weekly plan” agle hafte ke khaali dinon ke drafts banata hai.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open the AI assistant and press “Generate weekly plan”.',
        'AI assistant kholein aur “Generate weekly plan” dabayein.',
      ],
      ['Check the drafts in the calendar.', 'Drafts calendar mein check karein.'],
    ],
  }),
  job({
    id: 'brand-kit',
    nav: 'ai',
    path: 'ai',
    title: ['How do I fill in the brand kit?', 'Brand kit kaise bharein?'],
    words: 'brand kit|brand voice|logo|brand colours|tone|brand details|ब्रांड किट|लोगो|ब्रांड कलर',
    answer: [
      'The brand kit tells the AI how the client talks and looks.',
      'Brand kit se AI ko client ki bhasha aur look pata chalta hai.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open the AI assistant and go to “Brand kit”.',
        'AI assistant kholein aur “Brand kit” par jaayein.',
      ],
      [
        'Fill it in, or press “Research with AI” to get suggestions.',
        'Khud bharein, ya suggestions ke liye “Research with AI” dabayein.',
      ],
      ['Check it and press “Save brand kit”.', 'Check karein aur “Save brand kit” dabayein.'],
    ],
  }),
  job({
    id: 'ai-picture',
    nav: 'ai',
    path: 'ai',
    title: ['How do I make a picture with AI?', 'AI se photo kaise banayein?'],
    words:
      'ai image|ai picture|generate image|photo banana|poster banana|design banana|creative banana|फोटो बनाना|पोस्टर',
    answer: [
      'The AI assistant can make a picture and save it in Media.',
      'AI assistant picture banakar Media mein save kar sakta hai.',
    ],
    steps: [
      PICK_CLIENT,
      [
        'Open the AI assistant and go to the chat at the bottom of the page.',
        'AI assistant kholein aur page ke sabse neeche wali chat par jaayein.',
      ],
      [
        'Write what the picture should show and press “AI Image”.',
        'Likhein ki picture mein kya dikhna chahiye aur “AI Image” dabayein.',
      ],
      [
        'For a picture from your own photos, use “Images” in the Growth desk.',
        'Apni photos se picture banani ho to Growth desk ka “Images” tab use karein.',
      ],
    ],
  }),
  job({
    id: 'ai-video',
    nav: 'ai',
    path: 'ai/video',
    place: 'AI video',
    title: ['How do I make an AI video or voice?', 'AI video ya voice kaise banayein?'],
    words:
      'ai video|ai voice|presenter|avatar|voice over|talking video|video banana|एआई वीडियो|आवाज',
    answer: [
      'The AI video page makes a voice, a presenter who speaks it, or a short clip.',
      'AI video page voice, bolne wala presenter ya chhoti clip banata hai.',
    ],
    steps: [
      [
        'Pick one client and open “AI video” on the AI assistant page.',
        'Ek client chunein aur AI assistant page par “AI video” kholein.',
      ],
      ['Make a voice or a clip.', 'Voice ya clip banayein.'],
      [
        'Press “Make the video”, then save it to the media library.',
        '“Make the video” dabayein, phir media library mein save karein.',
      ],
    ],
  }),
  job({
    id: 'add-creator',
    nav: 'growth',
    path: 'growth?tab=creators',
    place: 'Growth desk: Creators',
    title: ['How do I add a creator or influencer?', 'Creator ya influencer kaise add karein?'],
    words:
      'add creator|influencer add|ugc creator|creator deal|collab karna|influencer code|इन्फ्लुएंसर जोड़ना',
    answer: [
      'Creators in the Growth desk keeps the deal, the dates and the orders of each person.',
      'Growth desk ka Creators tab har creator ki deal, dates aur orders rakhta hai.',
    ],
    steps: [
      [
        'Pick the client and open “Creators” in the Growth desk.',
        'Client chunein aur Growth desk mein “Creators” kholein.',
      ],
      [
        'Press “Add creator” and write who it is and what for.',
        '“Add creator” dabayein aur likhein kaun hai aur kis kaam ke liye.',
      ],
      ['Add the deliverables and a coupon code.', 'Deliverables aur coupon code jodein.'],
    ],
  }),
  job({
    id: 'make-product-post',
    nav: 'growth',
    path: 'growth?tab=products',
    place: 'Growth desk: Product posts',
    title: ['How do I make a post from a product?', 'Product ka post kaise banayein?'],
    words:
      'product post|product ki photo|product carousel|price post|shop product post|प्रोडक्ट का पोस्ट',
    answer: [
      'Product posts takes the photo and price from Shopify and makes the picture and caption.',
      'Product posts Shopify se photo aur price lekar picture aur caption banata hai.',
    ],
    steps: [
      [
        'Pick a client with a Shopify store and open “Product posts”.',
        'Shopify store wala client chunein aur “Product posts” kholein.',
      ],
      ['Pick products, then choose the look.', 'Products chunein, phir look chunein.'],
      [
        'Check the caption and channels, then press “Save drafts”.',
        'Caption aur channels check karein, phir “Save drafts” dabayein.',
      ],
    ],
  }),
  job({
    id: 'review-card',
    nav: 'growth',
    path: 'growth?tab=reviews',
    place: 'Growth desk: Customer reviews',
    title: [
      'How do I post a customer review or get a review link?',
      'Customer review ka post ya review link kaise banayein?',
    ],
    words:
      'review card|review post|review link|qr code|google review link|testimonial post|रिव्यू पोस्ट|क्यूआर कोड',
    answer: [
      'Customer reviews makes the picture post and the Google review link with a QR code.',
      'Customer reviews picture post aur QR code wala Google review link banata hai.',
    ],
    steps: [
      [
        'Pick the client and open “Customer reviews” in the Growth desk.',
        'Client chunein aur Growth desk mein “Customer reviews” kholein.',
      ],
      [
        'Paste the review and tick that the customer agreed.',
        'Review paste karein aur tick karein ki customer ne haan kaha.',
      ],
      ['Choose the look and press “Save drafts”.', 'Look chunein aur “Save drafts” dabayein.'],
      [
        'For the link, add the Place ID or review link lower on the page.',
        'Link ke liye page par neeche Place ID ya review link daalein.',
      ],
    ],
  }),
  job({
    id: 'make-bio-page',
    nav: 'bio',
    path: 'bio',
    title: ['How do I make a link for the Instagram bio?', 'Instagram bio ka link kaise banayein?'],
    words:
      'bio page banana|link in bio|linktree|insta bio link|bio shop|shop the post|बायो में लिंक',
    answer: [
      'You make a bio page and put its address in the Instagram bio.',
      'Bio page banayein aur uska address Instagram bio mein daalein.',
    ],
    steps: [
      [
        'Pick one client, open “Bio link page” and press “Make the first page” or “New page”.',
        'Ek client chunein, “Bio link page” kholein aur “Make the first page” ya “New page” dabayein.',
      ],
      [
        'Fill in the title and address, then add links, products or posts.',
        'Title aur address bharein, phir links, products ya posts jodein.',
      ],
      [
        'Tick “Published (publicly visible)” and press “Save page”.',
        '“Published (publicly visible)” tick karein aur “Save page” dabayein.',
      ],
      [
        'Copy the address into the Instagram bio.',
        'Address copy karke Instagram bio mein daalein.',
      ],
    ],
  }),
];

/** The everyday jobs: what people come to do. */
export const GUIDE_JOBS: readonly GuideEntry[] = [
  ...POSTS,
  ...SETUP,
  ...TALK,
  ...NUMBERS,
  ...IDEAS,
];
