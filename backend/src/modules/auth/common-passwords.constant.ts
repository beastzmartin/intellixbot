/** Frequently compromised passwords and bases ("password2026!" reduces to "password"). */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(
  `password passw0rd p@ssword p@ssw0rd pass qwerty qwertyuiop qwerty123 qwe asdfgh asdfghjkl zxcvbnm
  letmein welcome admin administrator root toor user guest login master hello hello123 monkey dragon
  sunshine princess football baseball basketball soccer superman batman spiderman trustno iloveyou
  iloveu lovely shadow michael jordan jennifer ashley charlie daniel thomas andrew jessica robert
  william killer hunter buster soccer harley ranger george computer internet samsung google facebook
  whatsapp instagram youtube linkedin twitter microsoft windows apple iphone android starwars pokemon
  naruto chelsea liverpool arsenal barcelona realmadrid cricket india pakistan bharat mumbai delhi
  karachi lahore krishna ganesh allah muhammad jesus christ blessed freedom whatever secret secret123
  changeme default temp temporary test testing tester demo sample example company business office
  manager employee project taskflow taskmanager workspace team teamwork abc abc123 abcd abcdef
  abcdefg abcdefgh a1b2c3 a1b2c3d4 1q2w3e 1q2w3e4r 1q2w3e4r5t q1w2e3r4 zaq12wsx qazwsx qazwsxedc
  123456 1234567 12345678 123456789 1234567890 0123456789 0987654321 987654321 111111 000000 121212
  123123 123123123 123321 654321 666666 696969 777777 888888 999999 112233 11223344 1111111111
  0000000000 1212121212 passwordpassword qwertyqwerty adminadmin welcomewelcome password1 password12
  password123 password1234 welcome1 welcome123 admin123 admin1234 letmein123 iloveyou1 qwerty12345
  summer winter spring autumn january february march april june july august september october
  november december monday tuesday wednesday thursday friday saturday sunday`
    .split(/\s+/)
    .filter(Boolean),
);
