import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateOnly } from '../packages/reminder-engine/index.js';
import { buildSearchTokens, detectRiskTier } from '../shared/tamil.js';
import { HIGH_RISK_KEYWORDS, type ItemCategory, type SkillCategory } from '../shared/config.js';
import { hashPassword, hashToken } from './lib/security.js';
import { writeAudit } from './db.js';

export const DEMO_INVITE_CODE = 'KAVE-RI40-MYLP';

export function seedDemoData(db: DatabaseSync): void {
  const existing = db.prepare(`SELECT COUNT(*) AS c FROM circles WHERE id = 'circ_kaveri'`).get() as { c: number };
  if (existing.c > 0) return;

  const now = new Date().toISOString();
  const today = dateOnly(new Date());
  const demoPw = hashPassword('demo1234');

  // 1. Create primary fictional 40-flat circle + a second closed circle for isolation tests
  db.prepare(
    `INSERT INTO circles (
      id, name, area, type, rules_en, rules_ta, languages_json,
      require_approval, quiet_start_hour, quiet_end_hour, default_max_days,
      prohibited_items_json, ai_enabled, ai_provider, whatsapp_baseline_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'circ_kaveri',
    'Kaveri Enclave (40 Flats)',
    'Mylapore, Chennai',
    'apartment',
    '1. Default borrowing period is 3 days unless the owner agrees otherwise.\n2. Return items clean, dry, and with all accessories listed.\n3. Quiet hours for requests and reminders: 10 PM to 7 AM.\n4. Prohibited items: cash/gold, medicines, fireworks, gas cylinders, illegal items.\n5. Lending is at both parties’ own risk. The app only keeps neutral records.',
    '1. உரிமையாளர் வேறுவிதமாக ஒப்புக்கொண்டால் தவிர இயல்பு கடன் காலம் 3 நாட்கள்.\n2. பொருட்களை சுத்தமாகவும், உலர்ந்ததாகவும், துணைப் பொருட்களுடனும் திருப்பவும்.\n3. அமைதி நேரம்: இரவு 10 மணி முதல் காலை 7 மணி வரை.\n4. தடை செய்யப்பட்டவை: பணம்/நகை, மருந்துகள், பட்டாசுகள், எரிவாயு சிலிண்டர்.\n5. கடன் வழங்குவதும் பெறுவதும் இருவரின் சொந்தப் பொறுப்பே.',
    JSON.stringify(['ta', 'en']),
    0,
    22,
    7,
    3,
    JSON.stringify(['Fireworks / பட்டாசு', 'Prescription medicines / மருந்துகள்', 'Gas cylinders / எரிவாயு சிலிண்டர்', 'Cash or jewellery / பணம் அல்லது நகை']),
    0,
    'off',
    JSON.stringify({
      periodWeeks: 8,
      requestsPerWeek: 9,
      fulfilledRate: 0.44,
      avgHoursToFulfil: 18,
      lostOrForgottenItems: 3,
      note: 'Estimated from prior Kaveri Enclave WhatsApp group notes before pilot.',
    }),
    now,
  );

  // Active invite code for Kaveri Enclave
  db.prepare(
    `INSERT INTO invite_codes (id, circle_id, code_hash, code_prefix, display_code, created_by, expires_at, max_uses, uses_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'inv_kaveri_demo',
    'circ_kaveri',
    hashToken(DEMO_INVITE_CODE),
    DEMO_INVITE_CODE.slice(0, 4),
    DEMO_INVITE_CODE,
    'usr_a101',
    addDays(today, 90) + 'T23:59:59Z',
    100,
    0,
    now,
  );

  // 2. Create 40 fictional residents across Blocks A, B, C, D (10 flats each)
  const names = [
    'Lakshmi', 'Subramanian', 'Kavitha', 'Karthik', 'Meenakshi',
    'Aravind', 'Priya', 'Senthil', 'Revathi', 'Balaji',
    'Anitha', 'Muthu', 'Deepa', 'Rajesh', 'Gayathri',
    'Venkatesh', 'Shanthi', 'Prakash', 'Vijaya', 'Suresh',
    'Radhika', 'Ganesh', 'Uma', 'Harish', 'Padma',
    'Vikram', 'Nithya', 'Ramesh', 'Sudha', 'Dinesh',
    'Janaki', 'Manoj', 'Bhavani', 'Kishore', 'Sangeetha',
    'Ashok', 'Malathi', 'Vijay', 'Geetha', 'Narayanan',
  ];
  const blocks = ['A', 'B', 'C', 'D'];
  const userIds: string[] = [];

  for (let i = 0; i < 40; i++) {
    const block = blocks[Math.floor(i / 10)];
    const flatIdx = (i % 10) + 1;
    const floor = Math.ceil(flatIdx / 2);
    const unit = String(flatIdx % 2 === 1 ? 1 : 2).padStart(2, '0');
    const flatNum = `${block}-${floor}0${unit}`.replace('502', '502');
    const shortTag = `${block.toLowerCase()}${floor}0${flatIdx % 2 === 1 ? 1 : 2}`;
    const id = i === 0 ? 'usr_a101' : `usr_${shortTag}`;
    userIds.push(id);

    const role = i === 0 ? 'admin' : i === 1 ? 'co_admin' : i === 2 ? 'custodian' : 'member';
    const lang = i % 3 === 0 ? 'en' : 'ta';
    const phone = `98400${String(10000 + i * 137).slice(0, 5)}`;

    db.prepare(
      `INSERT INTO users (id, handle, password_hash, display_name, flat_number, block, phone, preferred_language, first_loan_ack, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, `${shortTag}@kaveri.local`, demoPw, names[i], flatNum, block, phone, lang, i < 12 ? 1 : 0, now);

    db.prepare(
      `INSERT INTO memberships (circle_id, user_id, role, status, flat_verified, joined_at)
       VALUES (?, ?, ?, 'active', 1, ?)`,
    ).run('circ_kaveri', id, role, now);
  }

  // Keep well-known demo member alias b203@kaveri.local
  db.prepare(`UPDATE users SET handle = 'b203@kaveri.local', flat_number = 'B-203' WHERE id = 'usr_b201'`).run();

  // 3. Seasonal Drive (Monsoon Prep)
  db.prepare(
    `INSERT INTO seasonal_drives (id, circle_id, title_en, title_ta, description, start_date, end_date, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    'drv_monsoon',
    'circ_kaveri',
    'Northeast Monsoon Prep Drive',
    'வடகிழக்கு பருவமழை தயார் சேகரிப்பு',
    'Temporary sharing of emergency lights, tarpaulins, wet vacuums, umbrellas, and balcony drain snakes.',
    addDays(today, -5),
    addDays(today, 30),
    now,
  );

  // 4. 60 Items (50 member-owned + 10 Association Shelf)
  const itemTemplates: Array<[string, string, ItemCategory, string, string[], string, boolean]> = [
    ['Bosch Impact Drill 550W', 'பாஷ் துளையிடும் இயந்திரம்', 'tools', 'Concrete & wood drilling kit', ['Chuck key', '8 drill bits', 'Carry case'], 'Unplug before changing bits. Wear eye protection.', true],
    ['12-ft Aluminium Step Ladder', '12 அடி அலுமினிய ஏணி', 'tools', 'Sturdy foldable ladder for ceiling work', ['Rubber shoes intact'], 'Do not stand on top step. Use on flat ground.', true],
    ['Stanley Socket Wrench Set', 'ஸ்டான்லி ரெஞ்ச் பெட்டி', 'tools', '24-piece metric spanner & ratchet set', ['Ratchet', '22 sockets', 'Box'], '', false],
    ['Cordless Screwdriver 3.6V', 'சார்ஜபிள் ஸ்க்ரூடிரைவர்', 'tools', 'Handy for furniture assembly', ['USB cable', '12 bits'], '', false],
    ['Glue Gun with Sticks', 'குளூ கன்', 'tools', 'Craft and light repair glue gun', ['5 glue sticks'], 'Nozzle gets hot. Keep away from kids.', false],
    ['Steel Hammer 500g', 'இரும்பு சுத்தி', 'tools', 'Claw hammer with rubber grip', [], '', false],
    ['Digital Multimeter', 'டிஜிட்டல் மல்டிமீட்டர்', 'electronics', 'Check batteries and continuity', ['Test probes'], 'Do not probe mains without licensed electrician.', true],
    ['Wire Stripper & Crimper', 'வயர் கட்டர்', 'tools', 'Clean wire stripping tool', [], '', false],
    ['Measuring Tape 5m', 'அளவிடும் டேப் 5மீ', 'tools', 'Retractable steel tape', [], '', false],
    ['Spirit Level 2ft', 'ஸ்பிரிட் லெவல்', 'tools', 'For straight frame hanging', [], '', false],
    ['Prestige 5L Pressure Cooker', 'பிரெஸ்டீஜ் 5லி பிரஷர் குக்கர்', 'kitchen', 'Stainless steel induction-base cooker', ['Whistle', 'Gasket', 'Separator'], 'Check gasket & vent tube before heating.', true],
    ['12-Litre Biryani Handi', '12 லிட்டர் பிரியாணி பானை', 'kitchen', 'Heavy-bottom vessel for family gatherings', ['Tight lid'], '', false],
    ['Philips Mixer Grinder', 'பிலிப்ஸ் மிக்சி கிரைண்டர்', 'kitchen', '750W spare mixie for guests/events', ['3 jars', '2 lids'], 'Ensure lid lock before starting.', false],
    ['Hand Blender', 'ஹேண்ட் பிளெண்டர்', 'kitchen', 'Immersion blender for soups and lassi', ['Whisk attachment'], '', false],
    ['Cake Baking Tray Set', 'கேக் பேக்கிங் தட்டுகள்', 'kitchen', 'Round & loaf non-stick tins', ['2 tins', 'Cooling rack'], '', false],
    ['Electric Kettle 1.5L', 'மின்சார கெட்டில்', 'kitchen', 'Fast boil stainless steel kettle', ['Base plate'], '', false],
    ['Idli Steamer 16-Piece', 'இட்லி பாத்திரம் 16 குழி', 'kitchen', 'Large festival idli cooker', ['4 plates', 'Lid'], '', false],
    ['Vacuum Cleaner Wet & Dry', 'தூசி உறிஞ்சி (வெட் & டிரை)', 'cleaning', '1200W great for sofas and monsoon spills', ['3 nozzles', 'Hose'], 'Remove paper filter before wet use.', false],
    ['Steam Mop', 'நீராவி மாப்', 'cleaning', 'Tile floor steam sanitizer', ['2 washable pads'], 'Let cool before refilling water.', false],
    ['Microfiber Window Wiper Kit', 'ஜன்னல் துடைப்பான் கருவி', 'cleaning', 'Telescopic pole for balcony glass', ['Pole', 'Squeegee'], '', false],
    ['Drain Cleaning Auger', 'வடிகால் சுத்தம் கம்பி', 'cleaning', '5m flexible coil for balcony drains', [], '', true],
    ['Garden Pruning Shears', 'தோட்ட வெட்டுக் கத்தரி', 'garden', 'Sharp bypass pruner for hibiscus/balcony', ['Safety lock'], '', false],
    ['15m Watering Hose & Nozzle', '15மீ தோட்டக் குழாய்', 'garden', 'Coiled hose for terrace plants', ['Tap adapter', 'Spray head'], '', false],
    ['Soil Trowel & Fork Set', 'மண் வெட்டி சிறிய கருவி', 'garden', '3-piece potting kit', ['Trowel', 'Fork', 'Weeder'], '', false],
    ['Extension Cord 10m Heavy', 'நீட்டிப்பு கம்பி 10மீ', 'electronics', 'Surge-protected 3-socket extension box', [], 'Keep dry and away from rain water.', false],
    ['HDMI Projector (1080p)', 'புரொஜெக்டர்', 'electronics', 'Great for terrace movie nights', ['Remote', 'HDMI cable', 'Power cord'], '', false],
    ['Portable Bluetooth Speaker', 'புளூடூத் ஸ்பீக்கர்', 'electronics', 'Clean sound for society gatherings', ['Charging cable'], '', false],
    ['Tripod Stand (Phone/Cam)', 'டிரைபாட் ஸ்டாண்ட்', 'electronics', 'Adjustable 5ft aluminium tripod', ['Phone clamp', 'Bag'], '', false],
    ['USB Label Printer', 'லேபிள் பிரிண்டர்', 'electronics', 'Thermal label maker for shelf bins', ['USB cable'], '', false],
    ['Badminton Racket Pair', 'பேட்மிண்டன் ராக்கெட் ஜோடி', 'sports', '2 lightweight rackets + cover', ['2 rackets', 'Cover'], '', false],
    ['Carrom Board Full Size', 'கேரம் போர்டு', 'sports', 'Competition-size plywood board', ['Coins', 'Striker', 'Powder'], '', false],
    ['Cricket Bat & Tennis Balls', 'கிரிக்கெட் பேட்', 'sports', 'Full-size Kashmir willow bat', ['2 balls'], '', false],
    ['Yoga Mat (Extra Thick)', 'யோகா பாய்', 'sports', 'Clean washable 8mm mat', ['Carry strap'], '', false],
    ['Baby Stroller Foldable', 'குழந்தை தள்ளுவண்டி', 'kids_baby', 'Compact stroller for visiting grandkids', ['Canopy', 'Seat belt'], 'Check wheel brake lock before use.', false],
    ['Kids Wooden Balance Bike', 'குழந்தைகள் சமநிலை சைக்கிள்', 'kids_baby', 'For ages 2 to 5 in courtyard', [], 'Always use inside complex courtyard.', false],
    ['Board Games Combo', 'விளையாட்டுப் பெட்டிகள்', 'kids_baby', 'Catan, Sequence, Chess', ['All dice & cards'], '', false],
    ['Portable Kids Study Table', 'குழந்தை படிப்பு மேஜை', 'kids_baby', 'Foldable bed/floor laptop table', [], '', false],
    ['Brass Kuthu Vilakku Pair', 'குத்துவிளக்கு ஜோடி', 'party_event', 'Traditional brass lamps for functions', ['2 lamps'], '', false],
    ['Serial LED String Lights', 'சீரியல் விளக்குகள்', 'party_event', '20m warm white balcony festoon lights', ['Plug adapter'], 'Use dry indoor socket only.', true],
    ['Foldable Buffet Table 6ft', 'மடிப்பு மேஜை 6 அடி', 'party_event', 'White resin table for pooja/birthday', [], '', false],
    ['Thermal Coffee Dispenser 5L', 'வெப்ப காபி ஜக் 5லி', 'party_event', 'Insulated flask for association meetings', ['Ladle'], '', false],
    ['Ponniyin Selvan Full Set', 'பொன்னியின் செல்வன் தொகுப்பு', 'books', '5-volume Tamil classic hardcover', ['Vol 1-5'], '', false],
    ['Thirukkural Commentary', 'திருக்குறள் உரை புத்தகம்', 'books', 'Bilingual Tamil-English edition', [], '', false],
    ['Tamil Kids Story Collection', 'தமிழ் குழந்தை கதைகள்', 'books', '10 illustrated bedtime books', ['10 books'], '', false],
    ['Home Gardening Handbook', 'வீட்டுத் தோட்டம் வழிகாட்டி', 'books', 'Terrace organic growing guide', [], '', false],
    ['Large Suitcase 28-inch', 'பெரிய பயணப் பெட்டி', 'travel', 'Hard-shell spinner with TSA lock', [], '', false],
    ['Trekking Backpack 45L', 'பயண முதுகுப்பை 45லி', 'travel', 'Rain-cover included', ['Rain cover'], '', false],
    ['Car Tyre Inflator 12V', 'கார் காற்று நிரப்பி', 'travel', 'Portable digital tyre pump', ['Nozzle tips'], '', false],
    ['Digital BP Monitor (Omron)', 'ரத்த அழுத்தமானி', 'medical_aids', 'Upper-arm automatic BP cuff', ['Cuff', 'Pouch', 'Adapter'], 'Not a substitute for medical advice.', false],
    ['Infrared Thermometer', 'தெர்மாமீட்டர்', 'medical_aids', 'Non-contact forehead thermometer', [], '', false],
    // 10 Association Shelf items (community owned!)
    ['Association Folding Chairs (6)', 'சங்க மடிப்பு நாற்காலிகள் (6)', 'party_event', 'Stackable plastic chairs for flat events', ['6 chairs'], '', false],
    ['Association Folding Chairs (6B)', 'சங்க மடிப்பு நாற்காலிகள் (6B)', 'party_event', 'Second stack of 6 community chairs', ['6 chairs'], '', false],
    ['Association Folding Wheelchair', 'சங்க சக்கர நாற்காலி', 'medical_aids', 'Emergency & elder mobility wheelchair', ['Footrests'], 'Check wheel locks before seating.', false],
    ['Association Walking Stick Quad', 'சங்க நான்கு கால் ஊன்றுகோல்', 'medical_aids', 'Adjustable height support cane', [], '', false],
    ['Association 8-ft Fibre Ladder', 'சங்க 8 அடி ஏணி', 'tools', 'Non-conductive ladder for lamp changes', ['Lock pins'], 'Safe for light indoor electrical reach.', true],
    ['Association Heavy Drill Kit', 'சங்க துளையிடும் பெட்டி', 'tools', 'Community Bosch hammer drill + anchors', ['12 bits', 'Goggles', 'Case'], 'Custodian demo required for first use.', true],
    ['Association Emergency LED Lantern', 'சங்க அவசர LED விளக்கு', 'electronics', 'Rechargeable 12-hr backup lantern', ['Charge cable'], '', true],
    ['Association Emergency Tarpaulin', 'சங்க தார்ப்பாய்', 'garden', '12x10ft waterproof monsoon cover', ['4 tie ropes'], '', true],
    ['Association Big Umbrellas (4)', 'சங்க பெரிய குடைகள் (4)', 'travel', '4 golf-size umbrellas at security lobby', ['4 umbrellas'], '', true],
    ['Association Singer Sewing Machine', 'சங்க தையல் இயந்திரம்', 'tools', 'Portable electric sewing machine', ['Pedal', 'Bobbins', 'Cover'], 'Unplug after use.', false],
  ];

  const itemIds: string[] = [];
  for (let i = 0; i < itemTemplates.length; i++) {
    const [nameEn, nameTa, category, description, accessories, safetyNotes, isMonsoonOrHigh] = itemTemplates[i];
    const isAssoc = i >= 50;
    const ownerId = isAssoc ? null : userIds[i % 35];
    const id = `itm_${String(i + 1).padStart(3, '0')}`;
    itemIds.push(id);
    const assetCode = isAssoc ? `KE-ASC-${String(i - 49).padStart(3, '0')}` : `KE-ITM-${String(i + 1).padStart(3, '0')}`;
    const riskTier = detectRiskTier(`${nameEn} ${nameTa}`, HIGH_RISK_KEYWORDS);
    const searchIndex = buildSearchTokens([nameEn, nameTa, description, category]).join(' ');
    const isMonsoon = isMonsoonOrHigh && (i === 17 || i === 20 || i === 56 || i === 57 || i === 58);

    db.prepare(
      `INSERT INTO items (
        id, circle_id, asset_code, name_en, name_ta, category, description,
        condition, accessories_json, owner_id, is_association_shelf, custodian_id,
        max_days, owner_present_required, ask_first, pickup_place, safety_notes,
        risk_tier, visibility, allowed_blocks_json, fee_note, seasonal_drive_id,
        ical_token_hash, search_index, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      'circ_kaveri',
      assetCode,
      nameEn,
      nameTa,
      category,
      description,
      i % 7 === 0 ? 'fair' : i % 3 === 0 ? 'new' : 'good',
      JSON.stringify(accessories),
      ownerId,
      isAssoc ? 1 : 0,
      isAssoc ? 'usr_a103' : null,
      category === 'books' ? 14 : category === 'medical_aids' ? 14 : 3,
      riskTier === 'high' ? 1 : 0,
      isAssoc ? 0 : 1,
      isAssoc ? 'Clubhouse Store / Security Desk' : `Block ${blocks[Math.floor((i % 35) / 10)]} lobby`,
      safetyNotes,
      riskTier,
      i === 4 ? 'blocks' : 'circle',
      i === 4 ? JSON.stringify(['A', 'B']) : JSON.stringify([]),
      i === 25 ? 'Optional ₹100 refundable deposit noted privately' : '',
      isMonsoon ? 'drv_monsoon' : null,
      hashToken(`ical_${id}_demo`),
      searchIndex,
      now,
    );
  }

  // Maintenance logs for Association Shelf items
  db.prepare(
    `INSERT INTO maintenance_logs (id, circle_id, item_id, logged_by, entry_type, note, cost_note, next_due_date, created_at)
     VALUES (?, 'circ_kaveri', 'itm_053', 'usr_a103', 'inspection', 'Wheel brakes oiled and tyres checked.', 'No cost', ?, ?)`,
  ).run('mnt_001', addDays(today, 60), now);
  db.prepare(
    `INSERT INTO maintenance_logs (id, circle_id, item_id, logged_by, entry_type, note, cost_note, next_due_date, created_at)
     VALUES (?, 'circ_kaveri', 'itm_056', 'usr_a103', 'repair', 'Replaced 2 worn masonry drill bits.', '₹220 from association petty cash', ?, ?)`,
  ).run('mnt_002', addDays(today, 90), now);

  // 5. 15 Skills (offers & requests)
  const skillsData: Array<[string, 'offer' | 'request', SkillCategory, string, string, string, string, 'free' | 'volunteer' | 'own_rate', string, string, boolean, boolean]> = [
    ['usr_a101', 'offer', 'form_filling', 'TN e-Sevai & Senior Form Filling', 'இ-சேவை & முதியோர் படிவ உதவி', 'Help with ration card, pension, and online municipal forms.', 'Weekends 10am–1pm', 'volunteer', '', 'Never share OTPs or bank PINs.', false, false],
    ['usr_a102', 'offer', 'repairs', 'Basic Plumbing & Tap Washer Swap', 'குழாய் & வாஷர் சரிசெய்தல்', 'Simple dripping taps, flush tank float checks.', 'Evenings 6–8pm', 'free', '', 'Major electrical or pressurized work should use a licensed professional.', false, true],
    ['usr_a104', 'offer', 'tutoring', 'Class 6–10 Maths Mentoring', '6–10 வகுப்பு கணிதம் வழிகாட்டல்', 'Friendly homework help in clubhouse library.', 'Tue & Thu 5–6:30pm', 'volunteer', '', 'Shared space tutoring only. No vetting/certification implied.', true, false],
    ['usr_a105', 'offer', 'tailoring', 'Blouse & Hem Alteration', 'ஜாக்கெட் & துணி தையல் உதவி', 'Simple stitching, zips, and school uniform hems.', 'Sat afternoons', 'own_rate', '₹100–250 agreed directly (no app fee)', 'Bring thread matching fabric.', false, true],
    ['usr_a201', 'offer', 'computer_help', 'Smartphone & Laptop Cleanup', 'மொபைல் & கணினி உதவி', 'UPI safety tips, backup setup, printer wifi help.', 'Sundays', 'free', '', 'Always keep personal passwords private.', false, true],
    ['usr_a202', 'offer', 'language_practice', 'Spoken Tamil Practice for Newcomers', 'புதியவர்களுக்கு தமிழ் பேச்சு பயிற்சி', 'Casual 30-min evening courtyard chats.', 'Wed & Fri 6:30pm', 'free', '', '', false, true],
    ['usr_a301', 'offer', 'cooking', 'Traditional Millet & Filter Coffee Demo', 'சிறுதானிய சமையல் & பில்டர் காபி', 'Sharing family recipes with neighbours.', 'Monthly Sunday', 'free', '', 'Check food allergies in advance.', false, false],
    ['usr_a302', 'offer', 'gardening', 'Terrace Composting & Pest Care', 'மாடி தோட்டம் & இயற்கை உரம்', 'Neem oil sprays and soil mix guidance.', 'Sat mornings', 'volunteer', '', '', false, true],
    ['usr_a401', 'offer', 'pet_care', 'Weekend Dog Walking (Courtyard)', 'செல்லப்பிராணி நடை உதவி', 'Evening walks inside Kaveri Enclave campus.', 'Sat–Sun 6:30pm', 'own_rate', '₹150/walk agreed privately', 'Leash required at all times.', false, false],
    ['usr_b101', 'offer', 'tutoring', 'Spoken English Reading Club (Kids)', 'குழந்தைகள் ஆங்கில வாசிப்பு குழு', 'Storytelling circle in Block B courtyard.', 'Sundays 10am', 'volunteer', '', 'Parent presence welcome in shared space.', true, false],
    ['usr_b201', 'offer', 'repairs', 'Bicycle Brake & Chain Tune-up', 'சைக்கிள் பிரேக் & செயின் சீரமைப்பு', 'Oiling, puncture patch, brake wire tweak.', 'Weekends', 'free', '', '', false, true],
    ['usr_b202', 'offer', 'form_filling', 'Income Tax Basics Guidance (Not Filing)', 'வரி விவர புரிதல் உதவி', 'Explain Form-16 sections for youngsters.', 'By request', 'free', '', 'Not certified tax/legal advice.', false, false],
    ['usr_c101', 'request', 'computer_help', 'Need help installing Tamil keyboard on phone', 'போனில் தமிழ் விசைப்பலகை அமைக்க உதவி', 'For my mother’s Android phone.', 'Any evening', 'free', '', '', false, false],
    ['usr_c201', 'request', 'tailoring', 'Need curtain length alteration', 'திரைச்சீலை நீளம் குறைக்க உதவி', '4 cotton curtains before Pongal.', 'This week', 'own_rate', 'Happy to pay directly', '', false, true],
    ['usr_d101', 'request', 'gardening', 'Want advice on jasmine plant yellowing', 'மல்லிகை செடி இலை மஞ்சள் ஆலோசனை', 'Balcony facing east.', 'Weekend', 'free', '', '', false, true],
  ];

  for (let i = 0; i < skillsData.length; i++) {
    const [memberId, kind, category, titleEn, titleTa, description, availability, rateType, rateNote, safetyScopeNote, involvesMinors, swapPreferred] = skillsData[i];
    db.prepare(
      `INSERT INTO skills (
        id, circle_id, member_id, kind, category, title_en, title_ta, description,
        availability, rate_type, rate_note, safety_scope_note, involves_minors,
        swap_preferred, status, created_at
      ) VALUES (?, 'circ_kaveri', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    ).run(
      `skl_${String(i + 1).padStart(3, '0')}`,
      memberId, kind, category, titleEn, titleTa, description, availability,
      rateType, rateNote, safetyScopeNote, involvesMinors ? 1 : 0, swapPreferred ? 1 : 0, now,
    );
  }

  // 6. Active loans, overdue return, returned loans (for dashboard & reminders)
  // Active loan (handed over, due in 2 days)
  db.prepare(
    `INSERT INTO loans (
      id, circle_id, item_id, borrower_id, owner_id, start_date, due_date, status,
      safety_acknowledged, first_loan_disclaimer_ack, pickup_condition, pickup_checklist_json,
      pickup_owner_confirmed_at, pickup_borrower_confirmed_at, created_at, updated_at
    ) VALUES (?, 'circ_kaveri', 'itm_001', 'usr_b201', 'usr_a101', ?, ?, 'handed_over', 1, 1, 'Clean, all bits present', ?, ?, ?, ?, ?)`,
  ).run('ln_active_1', addDays(today, -1), addDays(today, 2), JSON.stringify(['Chuck key', '8 drill bits', 'Carry case']), now, now, now, now);

  // Overdue loan (gentle reminder demo!)
  db.prepare(
    `INSERT INTO loans (
      id, circle_id, item_id, borrower_id, owner_id, start_date, due_date, status,
      safety_acknowledged, first_loan_disclaimer_ack, pickup_condition, pickup_checklist_json,
      pickup_owner_confirmed_at, pickup_borrower_confirmed_at, created_at, updated_at
    ) VALUES (?, 'circ_kaveri', 'itm_053', 'usr_a201', NULL, ?, ?, 'overdue', 1, 1, 'Good, brakes tight', ?, ?, ?, ?, ?)`,
  ).run('ln_overdue_1', addDays(today, -16), addDays(today, -2), JSON.stringify(['Footrests']), now, now, now, now);

  // Returned on-time loans (5 loans)
  for (let i = 0; i < 5; i++) {
    const start = addDays(today, -25 + i * 3);
    const due = addDays(start, 3);
    db.prepare(
      `INSERT INTO loans (
        id, circle_id, item_id, borrower_id, owner_id, start_date, due_date, status,
        safety_acknowledged, first_loan_disclaimer_ack, pickup_condition, return_condition,
        pickup_owner_confirmed_at, pickup_borrower_confirmed_at,
        return_owner_confirmed_at, return_borrower_confirmed_at, returned_at,
        thank_you_note, worked_well, created_at, updated_at
      ) VALUES (?, 'circ_kaveri', ?, ?, ?, ?, ?, 'returned', 1, 1, 'Good', 'Clean and intact', ?, ?, ?, ?, ?, 'Thank you so much, very helpful!', 1, ?, ?)`,
    ).run(
      `ln_done_${i + 1}`,
      itemIds[10 + i],
      userIds[5 + i],
      userIds[10 + i],
      start,
      due,
      now, now, now, now, due + 'T18:00:00Z', now, now,
    );
  }

  // Incoming requested loan
  db.prepare(
    `INSERT INTO loans (
      id, circle_id, item_id, borrower_id, owner_id, start_date, due_date, status,
      safety_acknowledged, first_loan_disclaimer_ack, created_at, updated_at
    ) VALUES (?, 'circ_kaveri', 'itm_002', 'usr_c101', 'usr_a102', ?, ?, 'requested', 1, 1, ?, ?)`,
  ).run('ln_req_1', addDays(today, 2), addDays(today, 4), now, now);

  // 7. Resolved issue + one open issue
  db.prepare(
    `INSERT INTO issues (
      id, circle_id, loan_id, item_name, raised_by_id, other_party_id, type,
      summary, proposed_fix, mediation_requested, status, resolution_note, created_at, updated_at
    ) VALUES (?, 'circ_kaveri', 'ln_done_1', 'Prestige 5L Pressure Cooker', 'usr_a301', 'usr_a104', 'damage',
      'Small dent noticed on rubber gasket edge after return.', 'replace', 0, 'resolved',
      'Both agreed borrower replaces ₹90 gasket privately; cooker tested fine.', ?, ?)`,
  ).run('iss_resolved_1', now, now);

  db.prepare(
    `INSERT INTO issue_messages (id, issue_id, author_id, author_name, body, is_mediator, created_at)
     VALUES ('imsg_1', 'iss_resolved_1', 'usr_a104', 'Karthik', 'Happy to drop off a new Prestige gasket at Block A lobby tomorrow.', 0, ?)`,
  ).run(now);

  // 8. Request board + popular missing items (for admin shelf insight)
  const reqs = [
    ['req_1', 'usr_b201', 'Need a drill Saturday 9 to 11', 'tools', 2, 2, 'Hanging curtain rod'],
    ['req_2', 'usr_c101', 'Pressure washer for balcony moss', 'cleaning', 3, 5, 'Monsoon cleanup'],
    ['req_3', 'usr_d101', 'Pressure washer for car parking', 'cleaning', 4, 4, 'Weekend wash'],
    ['req_4', 'usr_a301', 'Carpet shampoo machine', 'cleaning', 5, 6, 'Living room rug'],
    ['req_5', 'usr_a201', 'ஏணி வேண்டும் (12 ft ladder)', 'tools', 1, 2, 'Fan cleaning'],
    ['req_6', 'usr_b101', 'Dehumidifier for damp bedroom', 'electronics', 2, 7, 'Monsoon dampness'],
  ];
  for (const [rid, uid, q, cat, fromOff, toOff, note] of reqs) {
    db.prepare(
      `INSERT INTO requests (id, circle_id, requester_id, query_text, category, needed_from, needed_until, notes, status, share_token_hash, expires_at, created_at)
       VALUES (?, 'circ_kaveri', ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    ).run(rid, uid, q, cat, addDays(today, Number(fromOff)), addDays(today, Number(toOff)), note, hashToken(`shr_${rid}`), addDays(today, 14) + 'T23:59:59Z', now);
  }

  // 9. Circle notice
  db.prepare(
    `INSERT INTO notices (id, circle_id, author_id, title, body, created_at)
     VALUES ('ntc_1', 'circ_kaveri', 'usr_a101', 'Welcome to Pagirvu Nanbar pilot!', 'Please list 1–2 items gathering dust at home. Remember: quiet hours 10 PM–7 AM, no fees handled by app.', ?)`,
  ).run(now);

  // 10. Sample pilot feedback entries (synthetic demo)
  db.prepare(
    `INSERT INTO pilot_feedback (id, circle_id, respondent_label, age_group, language_used, barriers, privacy_concern, trust_note, unused_features, time_to_list_sec, time_to_voice_req_sec, time_to_handover_sec, created_at)
     VALUES ('pf_1', 'circ_kaveri', 'Resident #1 (Demo)', '60+', 'ta', 'Needed help taking the first photo', 'Liked that phone stays hidden until accepted', 'Feels safer than open WhatsApp group', 'iCalendar feed', 95, 22, 40, ?)`,
  ).run(now);

  writeAudit(db, 'circ_kaveri', 'usr_a101', 'seed.demo', 'circle', 'circ_kaveri', 'Seeded fictional 40-flat Kaveri Enclave circle with 60 items and 15 skills.');
}
