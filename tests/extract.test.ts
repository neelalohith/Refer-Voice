import assert from 'node:assert/strict';
import test from 'node:test';
import { extractWithRules } from '../lib/extract';

test('1. Hindi Devanagari referral with eclampsia, Indic digits, drugs, and PMJAY', () => {
  const res = extractWithRules({
    language: 'hi',
    transcript:
      'मरीज़ का नाम सुनीता देवी, उम्र २६ साल, ३४ हफ्ते की गर्भवती महिला। लगातार दौरे आ रहे हैं। BP 170/115, pulse 112, SpO2 94%. MgSO4 और Labetalol दिया है। emergency C-section और ICU चाहिए, PMJAY कार्ड है, 108 ambulance, संपर्क 9876543210.',
  });

  assert.equal(res.mode, 'rules');
  assert.equal(res.fields.patientName, 'सुनीता देवी');
  assert.equal(res.fields.age, 26);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 34);
  assert.equal(res.fields.vitals.bpSys, 170);
  assert.equal(res.fields.vitals.bpDia, 115);
  assert.equal(res.fields.vitals.pulse, 112);
  assert.equal(res.fields.vitals.spo2, 94);
  assert.match(res.fields.chiefComplaint || '', /Seizures/i);
  assert.ok(res.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(res.fields.treatmentGiven.includes('Labetalol'));
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('icu'));
  assert.equal(res.fields.scheme, 'PMJAY');
  assert.equal(res.fields.transport, '108 ambulance');
  assert.equal(res.fields.callback, '9876543210');
  assert.deepEqual(res.missingCritical, []);
});

test('2. Romanised Hindi referral with "by" BP format and PPH bleeding', () => {
  const res = extractWithRules({
    language: 'hi',
    transcript:
      'Mareez ka naam Kavita Sharma, 28 saal ki mahila, delivery ke baad bahut khoon beh raha hai. BP 90 by 60, pulse 126. Oxytocin aur IV fluids diya hai. Blood bank aur obstetrician chahiye.',
  });

  assert.equal(res.fields.patientName, 'Kavita Sharma');
  assert.equal(res.fields.age, 28);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.vitals.bpSys, 90);
  assert.equal(res.fields.vitals.bpDia, 60);
  assert.equal(res.fields.vitals.pulse, 126);
  assert.match(res.fields.chiefComplaint || '', /bleeding|PPH/i);
  assert.ok(res.fields.treatmentGiven.includes('Oxytocin'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.ok(res.fields.serviceNeeded.includes('blood_bank'));
  assert.ok(res.fields.serviceNeeded.includes('obstetrician'));
  assert.deepEqual(res.missingCritical, []);
});

test('3. English referral with "over" BP format, temperature, and prolonged labour', () => {
  const res = extractWithRules({
    language: 'en',
    transcript:
      'Patient name is Rekha Nair, 31 years old female, 39 weeks pregnant, prolonged labour pain since morning. BP 146 over 96, pulse 102, temp 101.2 F, SpO2 97%. Nifedipine and IV fluids given. Needs emergency C-section and NICU.',
  });

  assert.equal(res.fields.patientName, 'Rekha Nair');
  assert.equal(res.fields.age, 31);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 39);
  assert.equal(res.fields.vitals.bpSys, 146);
  assert.equal(res.fields.vitals.bpDia, 96);
  assert.equal(res.fields.vitals.pulse, 102);
  assert.equal(res.fields.vitals.temp, 101.2);
  assert.equal(res.fields.vitals.spo2, 97);
  assert.equal(res.fields.onsetTime, 'since morning');
  assert.ok(res.fields.treatmentGiven.includes('Nifedipine'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('nicu'));
  assert.equal(res.urgencySuggestion.level, 'AMBER');
});

test('4. Hinglish referral missing critical fields leaves them null and lists missingCritical', () => {
  const res = extractWithRules({
    language: 'hinglish',
    transcript:
      '32 weeks pregnant mahila, fits aa rahe hain, operation aur ventilator chahiye.',
  });

  assert.equal(res.fields.patientName, null);
  assert.equal(res.fields.age, null);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 32);
  assert.equal(res.fields.vitals.bpSys, null);
  assert.equal(res.fields.vitals.bpDia, null);
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('ventilator'));
  assert.ok(res.missingCritical.includes('patientName'));
  assert.ok(res.missingCritical.includes('age'));
  assert.ok(res.missingCritical.includes('vitals'));
  assert.ok(res.missingCritical.includes('treatmentGiven'));
  assert.ok(!res.missingCritical.includes('chiefComplaint'));
  assert.ok(!res.missingCritical.includes('serviceNeeded'));
});

test('5. Never guesses unknown fields when transcript only mentions vague symptoms', () => {
  const res = extractWithRules({
    language: 'en',
    transcript: 'Patient arrived with breathlessness and headache 2 hours ago.',
  });

  assert.equal(res.fields.patientName, null);
  assert.equal(res.fields.age, null);
  assert.equal(res.fields.sex, null);
  assert.equal(res.fields.gestationWeeks, null);
  assert.equal(res.fields.vitals.bpSys, null);
  assert.equal(res.fields.vitals.pulse, null);
  assert.equal(res.fields.scheme, null);
  assert.equal(res.fields.callback, null);
  assert.equal(res.fields.onsetTime, '2 hours ago');
  assert.match(res.fields.chiefComplaint || '', /Breathlessness/i);
});

test('6. Voice correction merges cleanly over existingFields (BP update)', () => {
  const initial = extractWithRules({
    language: 'hinglish',
    transcript:
      'Patient Pooja Verma, 25 saal, BP 160 by 110, daura aaya, MgSO4 diya, ICU chahiye.',
  });
  assert.equal(initial.fields.vitals.bpSys, 160);
  assert.equal(initial.fields.vitals.bpDia, 110);

  const corrected = extractWithRules({
    language: 'hinglish',
    transcript: 'BP 140 by 90',
    existingFields: initial.fields,
  });

  assert.equal(corrected.fields.patientName, 'Pooja Verma');
  assert.equal(corrected.fields.age, 25);
  assert.equal(corrected.fields.vitals.bpSys, 140);
  assert.equal(corrected.fields.vitals.bpDia, 90);
  assert.ok(corrected.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(corrected.fields.serviceNeeded.includes('icu'));
});

test('Follow-up can explicitly record that no treatment has been given', () => {
  const res = extractWithRules({ transcript: 'none', contextField: 'treatmentGiven' });
  assert.deepEqual(res.fields.treatmentGiven, ['None recorded']);
  assert.ok(!res.missingCritical.includes('treatmentGiven'));
});

test('7. Context-aware follow-up extraction fills patientName and age directly', () => {
  const step1 = extractWithRules({
    language: 'hi',
    transcript: '30 weeks pregnant, BP 150/95, labour pain, IV fluids diya, C-section chahiye.',
  });
  assert.ok(step1.missingCritical.includes('patientName'));
  assert.ok(step1.missingCritical.includes('age'));

  const step2 = extractWithRules({
    language: 'hi',
    transcript: 'Geeta Devi',
    existingFields: step1.fields,
    contextField: 'patientName',
  });
  assert.equal(step2.fields.patientName, 'Geeta Devi');

  const step3 = extractWithRules({
    language: 'hi',
    transcript: '24',
    existingFields: step2.fields,
    contextField: 'age',
  });
  assert.equal(step3.fields.age, 24);
  assert.deepEqual(step3.missingCritical, []);
});

test('8. Hindi Devanagari drugs, age, oxygen treatment vs SpO2 disambiguation', () => {
  const res = extractWithRules({
    language: 'hi',
    transcript:
      'मरीज़ का नाम राधा कुमारी, उम्र 29 वर्ष। सांस फूल रही है, SpO2 86%, BP 130/84. ऑक्सीजन लगाया है और मैग्नीशियम सल्फेट दिया है। वेंटिलेटर और आईसीयू चाहिए।',
  });

  assert.equal(res.fields.patientName, 'राधा कुमारी');
  assert.equal(res.fields.age, 29);
  assert.equal(res.fields.vitals.spo2, 86);
  assert.equal(res.fields.vitals.bpSys, 130);
  assert.equal(res.fields.vitals.bpDia, 84);
  assert.ok(res.fields.treatmentGiven.includes('Oxygen'));
  assert.ok(res.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(res.fields.serviceNeeded.includes('ventilator'));
  assert.ok(res.fields.serviceNeeded.includes('icu'));
  assert.equal(res.urgencySuggestion.level, 'RED');
});

test('9. Male patient extraction and state scheme recognition', () => {
  const res = extractWithRules({
    language: 'hinglish',
    transcript:
      'Patient Suresh Yadav, 42 saal purush, tez bukhar 102 F, pulse 118, BP 118/76. Antibiotics aur IV fluids diya. ICU chahiye, JSY state scheme card hai.',
  });

  assert.equal(res.fields.patientName, 'Suresh Yadav');
  assert.equal(res.fields.age, 42);
  assert.equal(res.fields.sex, 'M');
  assert.equal(res.fields.scheme, 'state scheme');
  assert.ok(res.fields.treatmentGiven.includes('Antibiotics'));
  assert.equal(res.urgencySuggestion.level, 'AMBER');
});

test('10. Negated bleeding/MgSO4 does not trigger false RED or treatment', () => {
  const res = extractWithRules({
    language: 'hinglish',
    transcript:
      'Patient Asha Patel, 23 saal, 38 weeks pregnant, mild labour pain, no bleeding, MgSO4 nahi diya, IV fluids diya. BP 122/80, pulse 84, SpO2 99%. Obstetrician chahiye.',
  });

  assert.equal(res.fields.patientName, 'Asha Patel');
  assert.ok(!res.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.equal(res.urgencySuggestion.level, 'INCOMPLETE');
});

test('11. Kannada native script referral with Kannada digits, seizures, MgSO4, C-section, ICU, and Ayushman', () => {
  const res = extractWithRules({
    language: 'kn',
    transcript:
      'ರೋಗಿಯ ಹೆಸರು ಸುನೀತಾ ದೇವಿ, ವಯಸ್ಸು ೨೬ ವರ್ಷ, ೩೪ ವಾರಗಳ ಗರ್ಭಿಣಿ. ತೀವ್ರ ಮೂರ್ಛೆ ಬರುತ್ತಿದೆ. ಬಿಪಿ 170 ಬೈ 115, ನಾಡಿ 114, ಎಸ್ ಪಿ ಒ 2 93%. ಮೆಗ್ನೀಸಿಯಮ್ ಸಲ್ಫೇಟ್ ಮತ್ತು ಲಬೆಟಾಲಾಲ್ ಕೊಟ್ಟಿದ್ದೇವೆ. ಸಿ ಸೆಕ್ಷನ್ ಮತ್ತು ಐಸಿಯು ಬೇಕು, ಆಯುಷ್ಮಾನ್ ಕಾರ್ಡ್ ಇದೆ, 108 ಆಂಬ್ಯುಲೆನ್ಸ್, ಫೋನ್ 98450 12345.',
  });

  assert.equal(res.fields.patientName, 'ಸುನೀತಾ ದೇವಿ');
  assert.equal(res.fields.age, 26);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 34);
  assert.equal(res.fields.vitals.bpSys, 170);
  assert.equal(res.fields.vitals.bpDia, 115);
  assert.equal(res.fields.vitals.pulse, 114);
  assert.equal(res.fields.vitals.spo2, 93);
  assert.match(res.fields.chiefComplaint || '', /Seizures/i);
  assert.ok(res.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(res.fields.treatmentGiven.includes('Labetalol'));
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('icu'));
  assert.ok(!res.fields.serviceNeeded.includes('nicu'));
  assert.equal(res.fields.scheme, 'PMJAY');
  assert.equal(res.fields.transport, '108 ambulance');
  assert.equal(res.fields.callback, '9845012345');
  assert.equal(res.urgencySuggestion.level, 'RED');
  assert.deepEqual(res.missingCritical, []);
});

test('12. Tamil native script referral with PPH bleeding, Oxytocin, Saline, Blood bank, and state scheme', () => {
  const res = extractWithRules({
    language: 'ta',
    transcript:
      'நோயாளியின் பெயர் கவிதா, வயது 28, 39 வாரம் கர்ப்பிணி. கடுமையான ரத்தப்போக்கு உள்ளது. பிபி 92 பை 60, நாடி 124, ஆக்சிஜன் 95%. ஆக்சிடோசின் மற்றும் சலைன் கொடுக்கப்பட்டது. மகப்பேறு மருத்துவர் மற்றும் இரத்த வங்கி தேவை, முதலமைச்சர் காப்பீடு அட்டை உள்ளது, ஆம்புலன்ஸ், போன் 98765 11223.',
  });

  assert.equal(res.fields.patientName, 'கவிதா');
  assert.equal(res.fields.age, 28);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 39);
  assert.equal(res.fields.vitals.bpSys, 92);
  assert.equal(res.fields.vitals.bpDia, 60);
  assert.equal(res.fields.vitals.pulse, 124);
  assert.equal(res.fields.vitals.spo2, 95);
  assert.match(res.fields.chiefComplaint || '', /bleeding|PPH/i);
  assert.ok(res.fields.treatmentGiven.includes('Oxytocin'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.ok(res.fields.serviceNeeded.includes('obstetrician'));
  assert.ok(res.fields.serviceNeeded.includes('blood_bank'));
  assert.equal(res.fields.scheme, 'state scheme');
  assert.equal(res.fields.callback, '9876511223');
  assert.equal(res.urgencySuggestion.level, 'RED');
  assert.deepEqual(res.missingCritical, []);
});

test('13. Telugu native script referral with prolonged labour, Nifedipine, C-section, NICU, and Aarogyasri', () => {
  const res = extractWithRules({
    language: 'te',
    transcript:
      'రోగి పేరు రేఖ నాయర్, వయస్సు 30 సంవత్సరాలు, 38 వారాల గర్భిణి. ఉదయం నుండి దీర్ఘకాల ప్రసవ నొప్పి ఉంది. బీపీ 148 బై 96, పల్స్ 104, ఎస్ పి ఓ 2 98%. నిఫెడిపిన్ మరియు డ్రిప్ ఇచ్చాము. సిజేరియన్ మరియు ఎన్ఐసియు కావాలి, ఆరోగ్యశ్రీ కార్డు ఉంది, 108 అంబులెన్స్, ఫోన్ 99001 22334.',
  });

  assert.equal(res.fields.patientName, 'రేఖ నాయర్');
  assert.equal(res.fields.age, 30);
  assert.equal(res.fields.sex, 'F');
  assert.equal(res.fields.gestationWeeks, 38);
  assert.equal(res.fields.vitals.bpSys, 148);
  assert.equal(res.fields.vitals.bpDia, 96);
  assert.equal(res.fields.vitals.pulse, 104);
  assert.equal(res.fields.vitals.spo2, 98);
  assert.ok(res.fields.treatmentGiven.includes('Nifedipine'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('nicu'));
  assert.ok(!res.fields.serviceNeeded.includes('icu'));
  assert.equal(res.fields.scheme, 'state scheme');
  assert.equal(res.fields.callback, '9900122334');
  assert.equal(res.urgencySuggestion.level, 'AMBER');
  assert.deepEqual(res.missingCritical, []);
});

test('14. Unpunctuated lowercase ASR output with spoken number words, spaced acronyms, and spaced mobile', () => {
  const res = extractWithRules({
    language: 'en',
    transcript:
      'patient name is ananya rao twenty six years old thirty five weeks pregnant fits since morning b p one sixty four over one ten pulse 116 s p o 2 ninety four percent m g s o 4 and i v fluids given needs see section and n i c u p m j a y scheme callback 98450 67890',
  });

  assert.equal(res.fields.patientName, 'Ananya Rao');
  assert.equal(res.fields.age, 26);
  assert.equal(res.fields.gestationWeeks, 35);
  assert.equal(res.fields.vitals.bpSys, 164);
  assert.equal(res.fields.vitals.bpDia, 110);
  assert.equal(res.fields.vitals.pulse, 116);
  assert.equal(res.fields.vitals.spo2, 94);
  assert.ok(res.fields.treatmentGiven.includes('MgSO4'));
  assert.ok(res.fields.treatmentGiven.includes('IV fluids'));
  assert.ok(res.fields.serviceNeeded.includes('emergency_csection'));
  assert.ok(res.fields.serviceNeeded.includes('nicu'));
  assert.equal(res.fields.scheme, 'PMJAY');
  assert.equal(res.fields.callback, '9845067890');
  assert.equal(res.urgencySuggestion.level, 'RED');
  assert.deepEqual(res.missingCritical, []);
});

test('15. Web Speech phonetic variants ("nifadipine and IVF Fluids given") normalize cleanly', () => {
  const res = extractWithRules({
    language: 'en',
    transcript: 'nifadipine and IVF Fluids given',
    contextField: 'treatmentGiven',
  });

  assert.deepEqual(res.fields.treatmentGiven, ['Nifedipine', 'IV fluids']);
});
