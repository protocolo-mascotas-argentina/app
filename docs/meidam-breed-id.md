# MEIDAM-AR · Borrador de anexo: `breed_id`

Estado: **borrador**, propuesto por mm-mobile. No forma parte de MEIDAM-AR Intercambio 0.3.0.

## Motivo

El criterio `breed_id` de la comparación de casos (anexo «Comparación de casos», peso 120) queda inactivo fuera de
misionmascota.org porque MEIDAM-AR transmite la raza como texto libre y no hay un catálogo compartido. Este anexo
propone uno para que dos plataformas cualesquiera puedan comparar razas.

## Campo

`pet.breed_id`: entero, opcional. Convive con `pet.breed` (texto libre), que sigue siendo lo que se muestra.

| Rango | Especie | Origen |
|---|---|---|
| 1–999 | perro (`D`) | número de estándar FCI |
| 9001–9999 | perro (`D`) | razas no reconocidas por la FCI, comunes en Argentina |
| 20001–29999 | gato (`C`) | catálogo propio (no hay un estándar único que tomar) |

- Un código pertenece a una sola especie. Un receptor descarta un `breed_id` cuyo rango no coincide con `pet.species`.
- Un receptor acepta un código dentro del rango aunque no esté en su tabla (puede venir de una tabla más nueva).
- **Mestizos y cruzas no llevan código.** «Mestizo», «cruza de…», «común europeo», «tipo…» dejan `breed_id` vacío:
  que dos animales sean mestizos no dice nada.

## Puntuación

- Similitud: 1 si los dos códigos son iguales, 0 si difieren, sin valor (criterio fuera) si falta en alguno.
- **Solo suma**, como `tags`: con similitud 1 aporta 120 a S y a W_a; con 0 no aporta nada a ninguno de los dos.
  La raza la informan personas que vieron al animal unos segundos o que lo describen de memoria; un error no debe
  hundir un par que por lo demás coincide.
- Sin `breed_id` en ambos lados el resultado es idéntico al del motor de referencia `misionmascota-petcompare/14`.
  Con el criterio activo el motor se identifica como `misionmascota-petcompare/14+breed_id/1`.

## Texto libre

Una plataforma puede derivar `breed_id` de `pet.breed` para casos que no lo traen (p. ej. publicaciones anteriores).
mm-mobile lo hace así: normaliza (minúsculas, sin acentos ni signos), descarta mezclas y aproximaciones, y busca un
alias exacto o, si no, el único alias que aparezca como palabras completas. Si aparecen dos razas, no hay código.
Un código derivado no se firma ni se reenvía como si lo hubiera declarado el autor.

## Tabla

Números FCI verificados el 2026-12-07 contra la nomenclatura definitiva de la FCI (https://www.fci.be/en/nomenclature/,
grupos 1 a 10). Pitbull (American Pit Bull Terrier) y American Bully no figuran en ella, ni en la lista provisoria. La fuente de verdad en mm-mobile es `src/lib/breeds.ts`; esta tabla se generó a partir de ese archivo.

### Perros · FCI

| Código | Raza | Alias reconocidos |
|---:|---|---|
| 1 | Pointer Inglés | pointer |
| 5 | Cocker Spaniel Inglés | cocker, cocker spaniel, cocker ingles |
| 11 | Bull Terrier | bullterrier |
| 12 | Fox Terrier de pelo liso | fox terrier pelo liso, fox terrier liso |
| 15 | Pastor Belga | ovejero belga, malinois, pastor belga malinois |
| 16 | Bobtail | antiguo pastor ingles, old english sheepdog |
| 45 | Boyero de Berna | bernes de la montana, bernes, boyero de berna |
| 50 | Terranova | newfoundland |
| 61 | San Bernardo |  |
| 65 | Maltés | maltes, bichon maltes |
| 76 | Staffordshire Bull Terrier | staffordshire, staffy |
| 85 | West Highland White Terrier | westie, west highland |
| 86 | Yorkshire Terrier | yorkshire, yorki, yorkie |
| 88 | Pastor de Shetland | shetland, sheltie |
| 97 | Pomerania | pomerania, lulu de pomerania, spitz aleman, spitz |
| 99 | Weimaraner | braco de weimar |
| 101 | Bulldog Francés | bulldog frances, buldog frances, frances |
| 111 | Golden Retriever | golden, golden retriver, goldens |
| 120 | Setter Irlandés | setter irlandes, setter |
| 122 | Labrador Retriever | labrador, labradora, labrador retriver |
| 136 | Cavalier King Charles Spaniel | cavalier, cavalier king charles |
| 143 | Dóberman | doberman, dobermann |
| 144 | Bóxer | boxer |
| 147 | Rottweiler | rotweiler, rottweiller, rott |
| 148 | Dachshund (Salchicha) | dachshund, salchicha, perro salchicha, teckel |
| 149 | Bulldog Inglés | bulldog ingles, buldog ingles |
| 153 | Dálmata | dalmata |
| 156 | Collie | collie de pelo largo, rough collie |
| 158 | Greyhound | galgo ingles |
| 161 | Beagle | beagel, bigle |
| 162 | Whippet |  |
| 163 | Basset Hound | basset |
| 166 | Ovejero Alemán | ovejero aleman, pastor aleman, ovejero, ovejera alemana |
| 167 | Cocker Spaniel Americano | cocker americano |
| 169 | Fox Terrier de pelo duro | fox terrier pelo duro, fox terrier duro |
| 172 | Caniche | caniche, caniche toy, caniche mini, poodle, french poodle, canichito |
| 181 | Schnauzer Gigante | schnauzer gigante |
| 182 | Schnauzer | schnauzer mediano, schnauzer estandar |
| 183 | Schnauzer Miniatura | schnauzer mini, schnauzer miniatura |
| 197 | Mastín Napolitano | mastin napolitano |
| 205 | Chow Chow | chow chow, chow |
| 207 | Pekinés | pekines, pequines |
| 208 | Shih Tzu | shih tzu, shitzu, shih-tzu, shitsu |
| 212 | Samoyedo | samoyed |
| 215 | Bichón Frisé | bichon frise, bichon |
| 218 | Chihuahua | chiguagua, chihuaha |
| 227 | Lhasa Apso | lhasa, lasa apso |
| 235 | Gran Danés | gran danes, dogo aleman |
| 253 | Pug | carlino, pug |
| 255 | Akita Inu | akita, akita inu |
| 257 | Shiba Inu | shiba |
| 270 | Husky Siberiano | husky, husky siberiano, siberiano |
| 285 | Galgo Español | galgo, galgo espanol |
| 286 | American Staffordshire Terrier | amstaff, american staffordshire |
| 292 | Dogo Argentino | dogo, dogo argentino |
| 297 | Border Collie | border, border collie |
| 309 | Shar Pei | shar pei, sharpei, shar-pei |
| 342 | Pastor Australiano | australiano, australian shepherd, aussie |
| 343 | Cane Corso | cane corso, corso |
| 345 | Jack Russell Terrier | jack russell, jack russel |
| 353 | Cimarrón Uruguayo | cimarron, cimarron uruguayo |

### Perros · fuera de la FCI

| Código | Raza | Alias reconocidos |
|---:|---|---|
| 9001 | Pitbull | pitbull, pit bull, pit, american pit bull terrier, pitbull terrier |
| 9002 | American Bully | bully, american bully |

### Gatos

| Código | Raza | Alias reconocidos |
|---:|---|---|
| 20001 | Siamés | siames, siamesa |
| 20002 | Persa | persa |
| 20003 | Angora Turco | angora, angora turco |
| 20004 | Maine Coon | maine coon, mainecoon |
| 20005 | Bengalí | bengali, bengal |
| 20006 | Ragdoll |  |
| 20007 | Británico de pelo corto | britanico, british shorthair, british |
| 20008 | Esfinge (Sphynx) | sphynx, esfinge |
| 20009 | Azul Ruso | azul ruso, ruso azul |
| 20010 | Exótico de pelo corto | exotico |
| 20011 | Siberiano | siberiano, gato siberiano |
| 20012 | Himalayo | himalayo |
| 20013 | Bosque de Noruega | bosque de noruega, noruego |
| 20014 | Scottish Fold | scottish, scottish fold |
| 20015 | Abisinio | abisinio, abisinia |
| 20016 | Sagrado de Birmania | birmano, sagrado de birmania |
| 20017 | Burmés | burmes |
