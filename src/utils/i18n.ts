// Screen words in the owner's language (Settings > Bhasha). Hinglish is the base text.
import { useStore } from './store';
import type { Lang } from '../domain/profile';

const T: Record<string, Partial<Record<Lang, string>>> = {
  Record: { hindi: 'रिकॉर्ड', marathi: 'नोंद' },
  'Record Scheme': { hindi: 'स्कीम रिकॉर्ड', marathi: 'स्कीम नोंदवा' },
  Schemes: { hindi: 'स्कीम', marathi: 'योजना' },
  PO: { hindi: 'ऑर्डर', marathi: 'ऑर्डर' },
  'Purchase Order': { hindi: 'खरीद ऑर्डर', marathi: 'खरेदी ऑर्डर' },
  Catalog: { hindi: 'कैटलॉग', marathi: 'कॅटलॉग' },
  Dukaan: { hindi: 'दुकान', marathi: 'दुकान' },
  Settings: { hindi: 'सेटिंग', marathi: 'सेटिंग्ज' },
  Profile: { hindi: 'प्रोफ़ाइल', marathi: 'प्रोफाइल' },
  Orb: { hindi: 'ओर्ब', marathi: 'ओर्ब' },
  Bhasha: { hindi: 'भाषा', marathi: 'भाषा' },
  'Aapka naam': { hindi: 'आपका नाम', marathi: 'तुमचे नाव' },
  'Dukaan ka naam': { hindi: 'दुकान का नाम', marathi: 'दुकानाचे नाव' },
  Mobile: { hindi: 'मोबाइल', marathi: 'मोबाईल' },
  Shehar: { hindi: 'शहर', marathi: 'शहर' },
  'Aapke baare mein': { hindi: 'आपके बारे में', marathi: 'तुमच्याबद्दल' },
  'WhatsApp number': { hindi: 'व्हाट्सऐप नंबर', marathi: 'व्हॉट्सॲप नंबर' },
  Email: { hindi: 'ईमेल', marathi: 'ईमेल' },
  'Dukaan ka prakar': { hindi: 'दुकान का प्रकार', marathi: 'दुकानाचा प्रकार' },
  Pata: { hindi: 'पता', marathi: 'पत्ता' },
  Pincode: { hindi: 'पिनकोड', marathi: 'पिनकोड' },
  Rajya: { hindi: 'राज्य', marathi: 'राज्य' },
  'Khulne ka time': { hindi: 'खुलने का समय', marathi: 'उघडण्याची वेळ' },
  'Band hone ka time': { hindi: 'बंद होने का समय', marathi: 'बंद होण्याची वेळ' },
  'License aur tax': { hindi: 'लाइसेंस और टैक्स', marathi: 'परवाना आणि कर' },
  'License type': { hindi: 'लाइसेंस प्रकार', marathi: 'परवाना प्रकार' },
  'License number': { hindi: 'लाइसेंस नंबर', marathi: 'परवाना क्रमांक' },
  'License kab tak': { hindi: 'लाइसेंस कब तक', marathi: 'परवाना कधीपर्यंत' },
  'Paisa lene ke liye': { hindi: 'पैसे लेने के लिए', marathi: 'पैसे घेण्यासाठी' },
  'UPI ID': { hindi: 'UPI आईडी', marathi: 'UPI आयडी' },
  'Udhaar ki yaad dilane wale WhatsApp mein ye UPI ID jayega.': { hindi: 'उधार की याद दिलाने वाले व्हाट्सऐप में यह UPI आईडी जाएगी।', marathi: 'उधारीच्या आठवण संदेशात हा UPI आयडी जाईल.' },
  'Photo badlo': { hindi: 'फोटो बदलें', marathi: 'फोटो बदला' },
  'Photo hatao': { hindi: 'फोटो हटाएं', marathi: 'फोटो काढा' },
  'Bolo: "Mera UPI patilwines@ybl hai"': { hindi: 'बोलिए: "मेरा UPI patilwines@ybl है"', marathi: 'बोला: "माझा UPI patilwines@ybl आहे"' },
  Save: { hindi: 'सेव करें', marathi: 'जतन करा' },
  'Save ho gaya': { hindi: 'सेव हो गया', marathi: 'जतन झाले' },
  Rang: { hindi: 'रंग', marathi: 'रंग' },
  Size: { hindi: 'आकार', marathi: 'आकार' },
  Chhota: { hindi: 'छोटा', marathi: 'लहान' },
  Beech: { hindi: 'मध्यम', marathi: 'मध्यम' },
  Bada: { hindi: 'बड़ा', marathi: 'मोठा' },
  'Awaaz ki lehar (ring)': { hindi: 'आवाज़ की लहर', marathi: 'आवाजाची लहर' },
  Chalu: { hindi: 'चालू', marathi: 'चालू' },
  Band: { hindi: 'बंद', marathi: 'बंद' },
  'Uski awaaz': { hindi: 'उसकी आवाज़', marathi: 'तिचा आवाज' },
  'Wo kis bhasha mein bole?': { hindi: 'वो किस भाषा में बोले?', marathi: 'ती कोणत्या भाषेत बोलावी?' },
  'Agli baat se nayi bhasha': { hindi: 'अगली बात से नई भाषा', marathi: 'पुढच्या बोलण्यापासून नवी भाषा' },
  'Bolo: "Orb ka rang hara karo"': { hindi: 'बोलिए: "ओर्ब का रंग हरा करो"', marathi: 'बोला: "ओर्बचा रंग हिरवा कर"' },
  'Bolo: "Marathi mein bolo"': { hindi: 'बोलिए: "हिंदी में बोलो"', marathi: 'बोला: "मराठीत बोल"' },
};

export const tr = (s: string, lang: Lang) => (lang === 'hinglish' ? s : T[s]?.[lang] ?? s);
/** Hook: t('Schemes') in the owner's language. */
export function useT() {
  const lang = useStore(s => s.profile.lang);
  return (s: string) => tr(s, lang);
}
