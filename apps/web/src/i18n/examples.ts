import { type Key, type Lang, LANGS, messages } from './messages';

const PREFIX: Record<Lang, string> = { en: 'e.g. ', si: 'උදා: ', ta: 'எ.கா. ' };
type Row = readonly [en: string, si: string, ta: string];
const same = (x: string): Row => [x, x, x];

/** A sample answer for each box people type into, by the box's label. All names and numbers are invented. */
const BY_LABEL: Partial<Record<Key, Row>> = {
  'f.name': ['Kumari Perera', 'කුමාරි පෙරේරා', 'குமாரி பெரேரா'], 'f.first_name': ['Kumari', 'කුමාරි', 'குமாரி'], 'f.last_name': ['Perera', 'පෙරේරා', 'பெரேரா'], 'f.nic': same('901234567V / 199012345678'), 'f.phone': same('0712345678'),
  'f.email': same('name@example.com'), 'f.email_optional': same('name@example.com'), 'f.address': ['12 Main Street', '12, ප්‍රධාන වීදිය', '12, பிரதான வீதி'], 'f.town': ['Welimada', 'වැලිමඩ', 'வெலிமடை'], 'f.occupation': ['Tailor', 'මැහුම්කරු', 'தையல்காரர்'], 'f.monthly_income': same('45,000'),
  'f.code': same('WM/001'), 'f.venue': ['Community hall', 'ප්‍රජා ශාලාව', 'சமூக மண்டபம்'], 'f.notes': ['Anything worth remembering', 'මතක තබා ගත යුතු දෙයක්', 'நினைவில் கொள்ள வேண்டியது'], 'f.description': ['Near the main road', 'ප්‍රධාන මාර්ගය අසල', 'பிரதான வீதிக்கு அருகில்'],
  'f.amount': same('20,000'), 'f.purpose': ['Buy a sewing machine', 'මහන මැෂිමක් මිලදී ගැනීමට', 'தையல் இயந்திரம் வாங்க'], 'f.collateral': ['Motorbike, WP ABC-1234', 'යතුරුපැදිය, WP ABC-1234', 'மோட்டார் சைக்கிள், WP ABC-1234'], 'f.reference': ['Bank slip 004512', 'බැංකු පත් අංක 004512', 'வங்கிச் சீட்டு 004512'],
  'f.term': same('24'), 'f.rate': same('18'), 'f.processing_fee': same('2'), 'f.insurance_fee': same('0.5'), 'f.client': ['Kumari or 901234567V', 'කුමාරි හෝ 901234567V', 'குமாரி அல்லது 901234567V'], 'f.group': ['Shakthi', 'ශක්ති', 'சக்தி'],
  'product.min': same('10,000'), 'product.max': same('100,000'), 'product.guarantors': same('2'), 'fee.fixed': same('100'), 'fee.percent': same('2'), 'fee.grace': same('7'), from: same('10,000'), to: same('25,000'), 'group.max': same('5'),
  'centre.length': same('60'), 'branch.manager': ['Sunil Fernando', 'සුනිල් ප්‍රනාන්දු', 'சுனில் பெர்னாண்டோ'], 'staff.no': same('E101'), 'staff.department': ['Field operations', 'ක්ෂේත්‍ර කටයුතු', 'களப் பணி'], 'staff.temp_password': same('Welcome2026x'),
  'aff.income': same('60,000'), 'aff.expenses': same('35,000'), 'aff.other': same('5,000'), 'aff.why': ['Her husband also earns a salary', 'ඇයගේ ස්වාමිපුරුෂයාටද වැටුපක් ලැබේ', 'அவரது கணவருக்கும் சம்பளம் உள்ளது'],
  'pay.find': ['Kumari or LN-000012', 'කුමාරි හෝ LN-000012', 'குமாரி அல்லது LN-000012'], 'pay.amount': same('1,103'), received: same('1,103'), reason: ['Entered twice by mistake', 'වැරදීමකින් දෙවරක් ඇතුළත් කළා', 'தவறுதலாக இருமுறை பதிவானது'], 'res.count': same('24'),
  'gua.relationship': ['Brother', 'සහෝදරයා', 'சகோதரர்'], 'meeting.issues': ['Members asked for a later time', 'සාමාජිකයින් පසු වේලාවක් ඉල්ලා සිටියහ', 'உறுப்பினர்கள் தாமதமான நேரம் கேட்டனர்'], 'meeting.find': ['Kumari', 'කුමාරි', 'குமாரி'], search: ['Kumari', 'කුමාරි', 'குமாரி'],
  'acc.debit': same('5,000'), 'acc.credit': same('5,000'), 'cash.counted': same('24,500'), 'cash.why': ['Rs 500 note missing, being checked', 'රු. 500 නෝට්ටුවක් අඩුයි, සොයමින් පවතී', 'ரூ. 500 நோட்டு குறைவு, சரிபார்க்கப்படுகிறது'], 'ai.ask': ['How do I reschedule a loan?', 'ණයක් නැවත සැලසුම් කරන්නේ කෙසේද?', 'கடனை எப்படி மறுசீரமைப்பது?'],
  'co.name': ['Diriya Micro Credit', 'දිරිය ක්ෂුද්‍ර ණය', 'திரிய நுண்கடன்'], 'co.registration': same('PV 12345'), 'co.licence': same('ML/2026/001'), 'co.reminder': same('1'), 'two.code': same('123456'),
  'cp.who': ['Mrs Perera', 'පෙරේරා මහත්මිය', 'திருமதி பெரேரா'], 'cp.what': ['The officer did not give a receipt', 'නිලධාරියා රිසිට්පතක් දුන්නේ නැත', 'அலுவலர் ரசீது தரவில்லை'], 'cp.how': ['Receipt printed and handed over', 'රිසිට්පත මුද්‍රණය කර භාර දුන්නා', 'ரசீது அச்சிட்டு வழங்கப்பட்டது'],
};
/** Where the same label means different things: a name can be a person's, a centre's or a product's. */
const SPECIAL = {
  centre: ['Mallawapitiya', 'මල්ලවපිටිය', 'மல்லவபிட்டிய'], group: ['Shakthi', 'ශක්ති', 'சக்தி'], product: ['Weekly Business Loan', 'සතිපතා ව්‍යාපාර ණය', 'வாராந்த வணிகக் கடன்'], branch: ['Welimada', 'වැලිමඩ', 'வெலிமடை'], branch_code: same('WM'),
  product_text: ['For small shops', 'කුඩා කඩ සඳහා', 'சிறு கடைகளுக்கு'], group_text: ['Neighbours who run food stalls', 'ආහාර කුටි පවත්වන අසල්වැසියෝ', 'உணவுக் கடை நடத்தும் அயலவர்கள்'],
  share: same('10,000'), entry: ['Office rent for December', 'දෙසැම්බර් කාර්යාල කුලිය', 'டிசம்பர் அலுவலக வாடகை'],
} satisfies Record<string, Row>;
export type Example = keyof typeof SPECIAL;

const found = {} as Record<Lang, Map<string, string>>;
/** The sample for a box, from its label as shown on screen, or from a named special case. */
export function exampleFor(lang: Lang, label: string, special?: Example): string | undefined {
  const at = LANGS.indexOf(lang);
  if (special) return PREFIX[lang] + SPECIAL[special][at];
  found[lang] ??= new Map(Object.entries(BY_LABEL).map(([k, row]) => [messages[k as Key][at], PREFIX[lang] + row![at]]));
  return found[lang].get(label);
}
