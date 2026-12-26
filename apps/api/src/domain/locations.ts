export const PROVINCES: Record<string, string[]> = {
  western: ['colombo', 'gampaha', 'kalutara'],
  central: ['kandy', 'matale', 'nuwara_eliya'],
  southern: ['galle', 'matara', 'hambantota'],
  northern: ['jaffna', 'kilinochchi', 'mannar', 'vavuniya', 'mullaitivu'],
  eastern: ['batticaloa', 'ampara', 'trincomalee'],
  north_western: ['kurunegala', 'puttalam'],
  north_central: ['anuradhapura', 'polonnaruwa'],
  uva: ['badulla', 'moneragala'],
  sabaragamuwa: ['ratnapura', 'kegalle'],
};

export const DISTRICTS = Object.values(PROVINCES).flat();
/** Main towns, offered as suggestions while typing. Any other place can be typed in. */
export const TOWNS: Record<string, string[]> = {
  colombo: ['Colombo 1 (Fort)', 'Colombo 2 (Slave Island)', 'Colombo 3 (Kollupitiya)', 'Colombo 4 (Bambalapitiya)', 'Colombo 5 (Narahenpita)', 'Colombo 6 (Wellawatta)', 'Colombo 7 (Cinnamon Gardens)', 'Colombo 8 (Borella)', 'Dehiwala', 'Mount Lavinia', 'Moratuwa', 'Sri Jayawardenepura Kotte', 'Maharagama', 'Nugegoda', 'Rajagiriya', 'Battaramulla', 'Piliyandala', 'Kesbewa', 'Homagama', 'Padukka', 'Hanwella', 'Avissawella'],
  gampaha: ['Negombo', 'Gampaha', 'Kelaniya', 'Wattala', 'Ja-Ela', 'Kadawatha', 'Ragama', 'Kiribathgoda', 'Kandana', 'Minuwangoda', 'Katunayake', 'Seeduwa', 'Liyanagemulla', 'Welisara', 'Dompe', 'Veyangoda', 'Mirigama', 'Divulapitiya', 'Nittambuwa', 'Attanagalla'],
  kalutara: ['Kalutara', 'Panadura', 'Horana', 'Beruwala', 'Aluthgama', 'Bentota', 'Wadduwa', 'Bandaragama', 'Ingiriya', 'Bulathsinhala', 'Mathugama', 'Agalawatta'],
  kandy: ['Kandy', 'Peradeniya', 'Gampola', 'Katugastota', 'Wattegama', 'Nawalapitiya', 'Kadugannawa', 'Pilimatalawa', 'Digana', 'Akurana', 'Harispattuwa'],
  matale: ['Matale', 'Dambulla', 'Sigiriya', 'Galewela', 'Ukuwela', 'Rattota', 'Pallepola'],
  nuwara_eliya: ['Nuwara Eliya', 'Hatton', 'Talawakele', 'Ginigathena', 'Walapane', 'Welimada', 'Bandarawela', 'Haputale'],
  galle: ['Galle', 'Hikkaduwa', 'Ambalangoda', 'Bentara', 'Baddegama', 'Elpitiya', 'Karapitiya'],
  kurunegala: ['Kurunegala', 'Kuliyapitiya', 'Narammala', 'Wariyapola', 'Pannala', 'Melsiripura', 'Mawathagama', 'Polgahawela', 'Alawwa', 'Bingiriya', 'Nikaweratiya', 'Giriulla', 'Hettipola'],
};
