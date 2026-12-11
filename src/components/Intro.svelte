<script lang="ts">
  /**
   * First-run intro: swipeable cards with slow looping drawings that explain the model
   * (cases live on phones, travel phone to phone, matching on the phone) and ask the person
   * to accept the terms of free software with no server and no moderation: a short friendly summary,
   * the full terms behind a tap. The second to last card offers a quick auto-import setup; the last
   * cannot be passed without ticking the box. Before those, "¿Qué te trae?" asks what brings the person here
   * (docs/roles.md): their answer opens the case form with the kind picked, or turns volunteer mode on.
   */
  import type { ImportPreset } from '../lib/settings';
  import type { Goal } from '../lib/roles';

  let {
    accepted = false,
    preset = 'off',
    ondone,
  }: { accepted?: boolean; preset?: ImportPreset; ondone: (preset: ImportPreset, goal: Goal) => void } = $props();

  const CARDS = 11;
  let track: HTMLDivElement;
  let i = $state(0);
  // svelte-ignore state_referenced_locally
  let agree = $state(accepted); // starts ticked when replayed from Ajustes
  // svelte-ignore state_referenced_locally
  let choice = $state<ImportPreset>(preset);
  let goal = $state<Goal>('');
  const GOALS: { v: Goal; t: string; d: string }[] = [
    { v: 'L', t: 'Perdí mi mascota', d: 'Cargás su caso y te mostramos los animales encontrados y vistos que se le parecen.' },
    { v: 'F', t: 'Encontré una', d: 'La tenés en tránsito: cargás el caso y te mostramos las familias que la buscan.' },
    { v: 'S', t: 'Vi una suelta', d: 'No la pudiste llevar: avisás dónde y cuándo la viste, y ayudás a su familia.' },
    { v: 'help', t: 'Quiero ayudar', d: 'Revisás casos de tu zona, votás comparaciones y seguís los casos que te importan.' },
    { v: '', t: 'Solo estoy mirando', d: 'Podés cargar un caso o activar el modo voluntario cuando quieras.' },
  ];
  const chain = [24, 82, 140, 198]; // card 5 phones, x of each
  const last = $derived(i === CARDS - 1);
  const nodes = [[30, 110], [78, 40], [128, 100], [178, 36], [214, 108]]; // card 3 network, same points as @keyframes hop

  function onscroll() {
    const n = Math.round(track.scrollLeft / track.clientWidth);
    if (n !== i) i = Math.max(0, Math.min(CARDS - 1, n));
  }

  function to(n: number) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: n * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  }

  function next() {
    if (!last) to(i + 1);
    else if (agree) ondone(choice, goal);
  }

  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') to(Math.min(CARDS - 1, i + 1));
    else if (e.key === 'ArrowLeft') to(Math.max(0, i - 1));
  }
</script>

<svelte:window {onkeydown} />

<!-- Shared shapes -->
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <defs>
    <symbol id="paw" viewBox="0 0 20 20">
      <ellipse cx="10" cy="13.5" rx="5" ry="4.2" />
      <ellipse cx="4" cy="8" rx="1.9" ry="2.4" />
      <ellipse cx="8" cy="4.6" rx="1.9" ry="2.5" />
      <ellipse cx="12" cy="4.6" rx="1.9" ry="2.5" />
      <ellipse cx="16" cy="8" rx="1.9" ry="2.4" />
    </symbol>
    <symbol id="phone" viewBox="0 0 24 40">
      <rect x="1" y="1" width="22" height="38" rx="4" fill="var(--card)" stroke="currentColor" stroke-width="1.6" />
      <line x1="9" y1="4.5" x2="15" y2="4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
    </symbol>
  </defs>
</svg>

<div class="intro" role="dialog" aria-modal="true" aria-label="Cómo funciona Misión Mascota">
  <header>
    <span class="count">{i + 1} / {CARDS}</span>
    {#if !last}<button class="btn ghost small" onclick={() => to(CARDS - 1)}>Saltar</button>{/if}
  </header>

  <div class="track" bind:this={track} {onscroll}>
    <!-- 1 · Welcome -->
    <section class="card" class:on={i === 0} aria-hidden={i !== 0}>
      <div class="art welcome">
        <img src="./icons/logo-square.png" alt="" width="500" height="500" />
        <svg viewBox="0 0 240 40" aria-hidden="true">
          {#each [0, 1, 2, 3, 4] as k}
            <use href="#paw" class="step" x={28 + k * 40} y={k % 2 ? 4 : 16} width="20" height="20" style="--k:{k}" />
          {/each}
        </svg>
      </div>
      <h2>Te damos la bienvenida</h2>
      <p>Misión Mascota ayuda a reunir mascotas perdidas con sus familias. Funciona <b>sin servidores y sin cuentas</b>: los casos viajan de teléfono en teléfono, con o sin internet.</p>
      <p class="hint">Deslizá para ver cómo funciona →</p>
    </section>

    <!-- 2 · Everything lives on your phone -->
    <section class="card" class:on={i === 1} aria-hidden={i !== 1}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          <g class="cloud">
            <path d="M28 62a12 12 0 0 1 4-23 16 16 0 0 1 30 2 10 10 0 0 1 4 21Z" fill="none" stroke="var(--muted)" stroke-width="2" />
            <line x1="26" y1="30" x2="70" y2="70" stroke="var(--danger)" stroke-width="2.5" stroke-linecap="round" />
          </g>
          <use href="#phone" x="90" y="22" width="60" height="100" color="var(--ink)" />
          {#each ['var(--lost)', 'var(--found)', 'var(--seen)'] as c, k}
            <g class="drop" style="--k:{k};--y:{40 + k * 22}px">
              <rect x="100" y="0" width="40" height="16" rx="3" fill="var(--soft)" stroke="var(--line)" />
              <rect x="100" y="0" width="4" height="16" rx="1.5" fill={c} />
              <line x1="108" y1="6" x2="132" y2="6" stroke="var(--muted)" stroke-width="1.5" stroke-linecap="round" />
              <line x1="108" y1="11" x2="124" y2="11" stroke="var(--line)" stroke-width="1.5" stroke-linecap="round" />
            </g>
          {/each}
          <g class="lock">
            <rect x="182" y="70" width="26" height="22" rx="4" fill="var(--accent)" />
            <path d="M187 70v-6a8 8 0 0 1 16 0v6" fill="none" stroke="var(--accent)" stroke-width="3" />
          </g>
        </svg>
      </div>
      <h2>Todo queda en tu teléfono</h2>
      <p>Los casos que cargás o recibís se guardan <b>solo en este teléfono</b>. No hay una base de datos central ni una empresa que los tenga.</p>
      <p>Tu teléfono tiene una firma propia: solo vos podés cambiar o cerrar tus casos.</p>
    </section>

    <!-- 3 · Phone to phone -->
    <section class="card" class:on={i === 2} aria-hidden={i !== 2}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          <g stroke="var(--line)" stroke-width="2" stroke-dasharray="4 5">
            <line x1="30" y1="110" x2="128" y2="100" />
            <line x1="78" y1="40" x2="178" y2="36" />
            <line x1="128" y1="100" x2="214" y2="108" />
          </g>
          <polyline points={nodes.map((n) => n.join(',')).join(' ')} fill="none" stroke="color-mix(in srgb, var(--accent) 45%, transparent)" stroke-width="2.5" stroke-linejoin="round" />
          {#each nodes as [x, y], k}
            <circle class="ring" cx={x} cy={y} r="18" fill="none" stroke="var(--accent)" stroke-width="2" style="--k:{k}" />
            <use href="#phone" x={x - 9} y={y - 15} width="18" height="30" color="var(--ink)" />
          {/each}
          <g class="hop">
            <rect x="-9" y="-6" width="18" height="12" rx="2.5" fill="var(--accent)" />
            <rect x="-6" y="-3" width="5" height="6" rx="1" fill="var(--accent-ink)" />
            <line x1="1" y1="-1" x2="6" y2="-1" stroke="var(--accent-ink)" stroke-width="1.2" />
            <line x1="1" y1="2" x2="4" y2="2" stroke="var(--accent-ink)" stroke-width="1.2" />
          </g>
        </svg>
      </div>
      <h2>Los casos viajan de mano en mano</h2>
      <p>Cuando dos teléfonos se encuentran, se pasan los casos que al otro le faltan. Así un aviso llega lejos aunque nadie tenga internet: <b>cada persona es un eslabón</b>.</p>
      <p>Cada caso da como mucho 8 saltos y vence solo después de unos meses.</p>
    </section>

    <!-- 4 · How to share -->
    <section class="card" class:on={i === 3} aria-hidden={i !== 3}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          <use href="#phone" x="20" y="20" width="66" height="110" color="var(--ink)" />
          <use href="#phone" x="154" y="20" width="66" height="110" color="var(--ink)" />
          <g transform="translate(33 50)">
            {#each Array(25) as _, k}
              <rect class="px" x={(k % 5) * 8} y={Math.floor(k / 5) * 8} width="7" height="7" rx="1" fill="var(--text)" style="--k:{(k * k + k * 3) % 7}" />
            {/each}
          </g>
          <g fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round">
            <path d="M168 54v-6h6M206 54v-6h-6M168 82v6h6M206 82v6h-6" />
          </g>
          <line class="scan" x1="170" y1="68" x2="204" y2="68" stroke="var(--accent)" stroke-width="1.5" />
          {#each [0, 1, 2] as k}
            <rect class="packet" x="90" y="64" width="9" height="9" rx="2" fill="var(--accent)" style="--k:{k}" />
          {/each}
        </svg>
      </div>
      <h2>Compartir es fácil</h2>
      <ul class="ways">
        <li><b>Cara a cara (la mejor):</b> en Compartir, cada teléfono escanea el QR del otro. Si están cerca, se conectan directo y se pasan todo en segundos.</li>
        <li><b>A distancia:</b> mandá un enlace de pedido o un archivo con casos por WhatsApp, correo o lo que uses.</li>
        <li><b>Un solo caso:</b> desde su página, con un QR o un archivo.</li>
      </ul>
    </section>

    <!-- 5 · Trust grows face to face -->
    <section class="card" class:on={i === 4} aria-hidden={i !== 4}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          {#each chain.slice(1) as x, k}
            <line class="link" x1={chain[k] + 12} y1="72" x2={x - 12} y2="72" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" pathLength="100" style="--k:{k}" />
            <g class="qr" style="--k:{k}">
              <rect x={(chain[k] + x) / 2 - 6} y="54" width="12" height="12" rx="2" fill="var(--card)" stroke="var(--accent)" stroke-width="1.4" />
              <rect x={(chain[k] + x) / 2 - 3} y="57" width="3" height="3" fill="var(--accent)" />
              <rect x={(chain[k] + x) / 2 + 1} y="61" width="2" height="2" fill="var(--accent)" />
            </g>
          {/each}
          {#each chain as x, k}
            <use href="#phone" x={x - 10} y="56" width="20" height="33" color="var(--ink)" />
            <g class="ok" style="--k:{k}">
              <circle cx={x} cy="40" r="8" fill="var(--found)" />
              <path d="M{x - 3.5} 40l2.5 2.5 4.5-5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </g>
          {/each}
          <rect x="24" y="112" width="174" height="10" rx="5" fill="var(--soft)" stroke="var(--line)" />
          <rect class="meter" x="24" y="112" width="174" height="10" rx="5" fill="var(--accent)" />
        </svg>
      </div>
      <h2>La confianza se contagia</h2>
      <p>La red es tan confiable como sus eslabones. <b>Cuanto más gente comparte cara a cara, con el QR de teléfono a teléfono y con personas en quienes confía</b>, más confiables son los casos que circulan.</p>
      <p>Cada caso llega por una cadena de manos conocidas, firmado por quien lo cargó. Quienes aportan casos reales ganan reputación en cada teléfono.</p>
    </section>

    <!-- 6 · Thanks to the places that help -->
    <section class="card" class:on={i === 5} aria-hidden={i !== 5}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          <rect x="62" y="52" width="116" height="78" rx="3" fill="var(--card)" stroke="var(--ink)" stroke-width="1.6" />
          {#each Array(8) as _, k}
            <path d="M{58 + k * 15.5} 38h15.5v14a7.75 7.75 0 0 1-15.5 0Z" fill={k % 2 ? 'var(--card)' : 'var(--accent)'} stroke="var(--ink)" stroke-width="1.2" />
          {/each}
          <rect x="74" y="72" width="44" height="34" rx="3" fill="var(--soft)" stroke="var(--line)" />
          <use href="#paw" x="85" y="78" width="22" height="22" fill="var(--accent)" />
          <rect x="132" y="72" width="32" height="58" rx="2" fill="var(--soft)" stroke="var(--line)" />
          <circle cx="158" cy="102" r="1.8" fill="var(--muted)" />
          <use href="#phone" x="22" y="96" width="20" height="33" color="var(--ink)" />
          <use href="#phone" x="198" y="96" width="20" height="33" color="var(--ink)" />
          {#each [0, 1] as k}
            <rect class="swap" x="44" y="108" width="8" height="8" rx="2" fill="var(--accent)" style="--k:{k}" />
          {/each}
          <path class="heart" d="M120 30c-4-6-14-4-12 4 1 4 7 8 12 12 5-4 11-8 12-12 2-8-8-10-12-4Z" fill="var(--danger)" />
        </svg>
      </div>
      <h2>Gracias a quienes abren sus puertas</h2>
      <p>A las <b>veterinarias, pet shops y comercios pet friendly</b> que dejan que la gente se acerque a compartir sus casos de forma segura: cara a cara, en un lugar conocido y con alguien de confianza cerca.</p>
      <p>Cada mostrador que se suma es un punto de encuentro donde los casos pasan de mano en mano. ¡Gracias por ser parte de la red!</p>
    </section>

    <!-- 7 · Matches -->
    <section class="card" class:on={i === 6} aria-hidden={i !== 6}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          {#each [{ x: 26, c: 'var(--lost)', cls: 'l' }, { x: 144, c: 'var(--found)', cls: 'r' }] as p}
            <g class="pc {p.cls}">
              <rect x={p.x} y="34" width="70" height="92" rx="8" fill="var(--card)" stroke="var(--line)" stroke-width="1.5" />
              <rect x={p.x + 6} y="40" width="58" height="46" rx="5" fill="var(--soft)" />
              <use href="#paw" x={p.x + 21} y="49" width="28" height="28" fill="var(--muted)" />
              <rect x={p.x + 6} y="92" width="26" height="8" rx="4" fill={p.c} />
              <line x1={p.x + 6} y1="110" x2={p.x + 58} y2="110" stroke="var(--line)" stroke-width="3" stroke-linecap="round" />
              <line x1={p.x + 6} y1="118" x2={p.x + 40} y2="118" stroke="var(--line)" stroke-width="3" stroke-linecap="round" />
            </g>
          {/each}
          <g class="badge">
            <circle cx="120" cy="24" r="17" fill="var(--accent)" />
            <text x="120" y="29" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-ink)">87</text>
          </g>
        </svg>
      </div>
      <h2>Comparaciones en tu teléfono</h2>
      <p>La app compara los casos sola, también sin internet: especie, zona, fechas, rasgos y fotos. Si un perdido se parece a un encontrado, <b>te avisa</b>.</p>
      <p>Cualquiera puede votar «Puede ser» o «No es». Son pistas, no certezas.</p>
    </section>

    <!-- 8 · What you publish travels -->
    <section class="card" class:on={i === 7} aria-hidden={i !== 7}>
      <div class="art">
        <svg viewBox="0 0 240 150" aria-hidden="true">
          {#each [[-70, -38], [70, -38], [-70, 38], [70, 38], [0, -52], [0, 52]] as [dx, dy], k}
            <g class="copy" style="--dx:{dx}px;--dy:{dy}px;--k:{k}">
              <rect x="108" y="60" width="24" height="30" rx="3" fill="var(--soft)" stroke="var(--line)" />
              <rect x="108" y="60" width="24" height="5" rx="2" fill="var(--accent)" />
            </g>
          {/each}
          <rect x="92" y="40" width="56" height="70" rx="6" fill="var(--card)" stroke="var(--ink)" stroke-width="1.6" />
          <rect x="92" y="40" width="56" height="10" rx="5" fill="var(--accent)" />
          <line x1="100" y1="60" x2="140" y2="60" stroke="var(--line)" stroke-width="3" stroke-linecap="round" />
          <line x1="100" y1="69" x2="130" y2="69" stroke="var(--line)" stroke-width="3" stroke-linecap="round" />
          <path class="sign" d="M100 96c4-8 7-8 7 0s4 4 6-2 4-6 5 1 3 4 6-1 5-4 7 1" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" pathLength="100" />
        </svg>
      </div>
      <h2>Lo que publicás, viaja</h2>
      <p>Un caso compartido se copia a teléfonos que no conocés. <b>No se puede borrar de los demás</b>: cerrarlo solo avisa que ya no está vigente.</p>
      <p>Pensá bien antes de poner tu teléfono, tu dirección o fotos con datos personales. La ubicación se redondea, pero tus contactos públicos viajan tal cual. Los privados quedan en tu teléfono: quien te busque te manda un aviso por la app.</p>
    </section>

    <!-- 9 · What brings you here: the role -->
    <section class="card" class:on={i === 8} aria-hidden={i !== 8}>
      <h2>¿Qué te trae?</h2>
      <p>Así te mostramos primero lo que más te sirve. Todo lo demás sigue a mano.</p>
      <div class="presets" role="radiogroup" aria-label="Qué te trae">
        {#each GOALS as g (g.v)}
          <label class:on={goal === g.v}>
            <input type="radio" bind:group={goal} value={g.v} />
            <span><b>{g.t}</b><small>{g.d}</small></span>
          </label>
        {/each}
      </div>
    </section>

    <!-- 10 · Quick auto-import setup -->
    <section class="card" class:on={i === 9} aria-hidden={i !== 9}>
      <div class="art small">
        <svg viewBox="0 0 240 110" aria-hidden="true">
          <path d="M56 40a14 14 0 0 1 5-27 19 19 0 0 1 35 2 12 12 0 0 1 5 25Z" fill="var(--soft)" stroke="var(--muted)" stroke-width="2" />
          <use href="#phone" x="154" y="22" width="44" height="74" color="var(--ink)" />
          {#each [0, 1, 2] as k}
            <rect class="pull" x="94" y="30" width="12" height="9" rx="2" fill="var(--accent)" style="--k:{k}" />
          {/each}
        </svg>
      </div>
      <h2>¿Traemos casos de tu zona?</h2>
      <p>La app puede importar sola los casos públicos de <b>misionmascota.org</b> cuando tengas conexión. Después funcionan sin internet y viajan a otros cuando compartís.</p>
      <div class="presets" role="radiogroup" aria-label="Importación automática">
        <label class:on={choice === 'small'}>
          <input type="radio" bind:group={choice} value="small" />
          <span><b>Pequeña</b><small>A 30 km de tu ubicación, del último mes. Se actualiza una vez por día. Usa pocos datos.</small></span>
        </label>
        <label class:on={choice === 'big'}>
          <input type="radio" bind:group={choice} value="big" />
          <span><b>Grande</b><small>Todo el país, últimos 4 meses. Se actualiza cada 3 días. Usa más datos y espacio, y llevás más casos a otros.</small></span>
        </label>
        <label class:on={choice === 'off'}>
          <input type="radio" bind:group={choice} value="off" />
          <span><b>Ahora no</b><small>Podés activarla o cambiarla en Ajustes.</small></span>
        </label>
      </div>
    </section>

    <!-- 11 · Community care: a short summary, the full terms one tap away -->
    <section class="card care" class:on={i === 10} aria-hidden={i !== 10}>
      <div class="art small">
        <svg viewBox="0 0 240 110" aria-hidden="true">
          {#each [[44, 30, -16], [192, 26, 14], [62, 84, 10], [178, 82, -12]] as [x, y, r], k}
            <use class="float-paw" href="#paw" x={x - 8} y={y - 8} width="16" height="16" fill="var(--accent)" style="--k:{k}; --r:{r}deg" />
          {/each}
          <g class="heart">
            <path d="M120 94C94 76 80 62 80 45a19 19 0 0 1 40-8 19 19 0 0 1 40 8c0 17-14 31-40 49Z" fill="color-mix(in srgb, var(--accent) 16%, var(--card))" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" />
            <use href="#paw" x="107" y="40" width="26" height="26" fill="var(--accent)" />
          </g>
        </svg>
      </div>
      <h2>Una app hecha entre todos</h2>
      <p>Misión Mascota es <b>software libre</b>, hecho por voluntarios. Los casos viajan de teléfono a teléfono, sin empresa ni moderadores en el medio: cada persona cuida lo que comparte. Algunas funciones extra usan internet para mejorar la experiencia, y podés apagarlas en Ajustes, en «Funciones con internet». Entre ellas, la app manda cada día <b>estadísticas de uso</b> a Misión Mascota, sin tu nombre, tus contactos ni tu ubicación exacta, para saber cuánto crece la red.</p>
      <ul class="tips">
        <li>Compartí solo los datos que quieras hacer públicos.</li>
        <li>Verificá siempre antes de entregar o recibir un animal.</li>
        <li>Hacé un respaldo desde Ajustes de vez en cuando.</li>
      </ul>
      <details class="terms">
        <summary>Leer los términos completos</summary>
        <ul class="rules">
          <li>Misión Mascota es <b>software libre y abierto</b>, hecho por voluntarios. Se ofrece <b>tal cual, sin garantías</b> de ningún tipo.</li>
          <li>La red de casos <b>no depende de ningún servidor</b> ni tiene moderadores: <b>nadie revisa</b> lo que se publica y nadie puede borrarlo de otros teléfonos.</li>
          <li>Algunas funciones secundarias sí usan un servidor para que la app funcione mejor: traer casos de misionmascota.org, mandar ahí los animales que viste, pasar avisos por el sitio, mandar estadísticas de uso (cuántos teléfonos usan la app, cuántos casos circulan y por qué zona, sin nombres, contactos ni ubicación exacta), conectar teléfonos que están en redes distintas y mostrar el fondo del mapa. No hacen falta para que la red funcione y <b>podés desactivarlas en Ajustes, en «Funciones con internet»</b>. Publicar un caso en el sitio o buscar coincidencias ahí también usan el servidor, pero solo cuando las tocás.</li>
          <li>Lo que compartas puede llegar a desconocidos y no se puede retirar.</li>
          <li>Desconfiá de quien pida dinero o datos por adelantado. Para encontrarte con alguien, elegí un lugar público y andá con una persona de confianza.</li>
          <li>Las comparaciones para revisar y los votos son sugerencias: <b>verificá siempre</b> antes de entregar o recibir un animal.</li>
          <li>Tus casos viven en este navegador. Si borrás sus datos, se pierden: hacé un respaldo desde Ajustes.</li>
        </ul>
      </details>
      <label class="agree">
        <input type="checkbox" bind:checked={agree} />
        <span>Leí cómo funciona y acepto los términos.</span>
      </label>
    </section>
  </div>

  <footer>
    <div class="dots" role="tablist" aria-label="Tarjetas">
      {#each Array(CARDS) as _, k}
        <button role="tab" class:on={k === i} aria-selected={k === i} aria-label="Tarjeta {k + 1}" onclick={() => to(k)}></button>
      {/each}
    </div>
    <div class="nav">
      {#if i > 0}<button class="btn" onclick={() => to(i - 1)}>Atrás</button>{/if}
      <button class="btn primary grow" onclick={next} disabled={last && !agree}>{last ? 'Acepto, empezar' : 'Siguiente'}</button>
    </div>
  </footer>
</div>

<style>
  .intro {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    max-width: 640px;
    width: 100%;
    margin: 0 auto;
    min-height: 3rem;
    padding: 0 1rem;
  }
  .count {
    font-size: 0.8rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .track {
    flex: 1;
    display: flex;
    overflow-x: auto;
    overflow-y: hidden;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    overscroll-behavior-x: contain;
  }
  .track::-webkit-scrollbar {
    display: none;
  }
  .card {
    flex: 0 0 100%;
    scroll-snap-align: center;
    scroll-snap-stop: always;
    overflow-y: auto;
    padding: 0.5rem max(1.25rem, calc(50% - 300px)) 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .card > :global(*) {
    transition: opacity 0.6s, transform 0.6s;
  }
  .card:not(.on) > h2,
  .card:not(.on) > p,
  .card:not(.on) > ul,
  .card:not(.on) > details {
    opacity: 0;
    transform: translateY(8px);
  }
  .card h2 {
    font-size: 1.35rem;
    margin: 0.4rem 0 0;
  }
  .card p,
  .card li {
    margin: 0;
    color: var(--text);
  }
  .hint {
    color: var(--muted) !important;
    font-size: 0.9rem;
    animation: nudge 3s ease-in-out infinite;
  }
  .art {
    display: grid;
    place-items: center;
    padding: 0.5rem 0;
  }
  .art svg {
    width: 100%;
    max-width: 360px;
    max-height: 32vh;
    overflow: visible;
  }
  .art.small svg {
    max-height: 18vh;
  }
  .welcome img {
    width: min(42vmin, 200px);
    height: auto;
    animation: float 6s ease-in-out infinite;
  }
  :global([data-theme='dark']) .welcome img {
    background: #fff; /* grey logo ink needs its light ground */
    border-radius: 24%;
  }
  .welcome svg {
    max-height: 7vh;
    fill: var(--accent);
  }
  ul {
    margin: 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.5rem;
  }
  .rules li {
    font-size: 0.9rem;
    color: var(--muted);
  }
  .tips {
    list-style: none;
    padding: 0;
  }
  .tips li {
    position: relative;
    padding-left: 1.5rem;
    font-size: 0.95rem;
  }
  .tips li::before {
    content: '';
    position: absolute;
    left: 0.15rem;
    top: 0.3em;
    width: 0.8rem;
    height: 0.45rem;
    border: solid var(--accent);
    border-width: 0 0 2.5px 2.5px;
    transform: rotate(-45deg);
  }
  .terms summary {
    cursor: pointer;
    color: var(--accent);
    font-size: 0.92rem;
    font-weight: 600;
    padding: 0.2rem 0;
  }
  .terms[open] summary {
    margin-bottom: 0.5rem;
  }
  .presets {
    display: grid;
    gap: 0.5rem;
  }
  .presets label {
    display: flex;
    gap: 0.7rem;
    align-items: flex-start;
    padding: 0.7rem 0.8rem;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--card);
    cursor: pointer;
  }
  .presets label.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--card));
  }
  .presets input {
    width: 1.2rem;
    height: 1.2rem;
    flex: none;
    margin: 0.15rem 0 0;
    accent-color: var(--accent);
  }
  .presets small {
    display: block;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .card:not(.on) > .presets {
    opacity: 0;
  }
  .agree {
    display: flex;
    gap: 0.7rem;
    align-items: flex-start;
    margin-top: 0.4rem;
    padding: 0.8rem;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--card);
    font-size: 0.95rem;
    font-weight: 600;
    cursor: pointer;
  }
  .agree:has(input:checked) {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--card));
  }
  .agree input {
    width: 1.3rem;
    height: 1.3rem;
    flex: none;
    margin: 0.1rem 0 0;
    accent-color: var(--accent);
  }
  footer {
    max-width: 640px;
    width: 100%;
    margin: 0 auto;
    padding: 0.5rem 1rem 0.9rem;
    display: grid;
    gap: 0.7rem;
  }
  .dots {
    display: flex;
    justify-content: center;
    gap: 0.25rem;
  }
  .dots button {
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 0;
    background: transparent;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .dots button::after {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 4px;
    background: var(--line);
    transition: width 0.4s, background 0.4s;
  }
  .dots button.on::after {
    width: 20px;
    background: var(--accent);
  }
  .nav {
    display: flex;
    gap: 0.5rem;
  }
  .grow {
    flex: 1;
  }

  /* ── Drawings: slow loops, paused on cards not in view ── */
  .card:not(.on) :global(*) {
    animation-play-state: paused !important;
  }
  .step {
    opacity: 0;
    animation: step 6s ease-in-out infinite;
    animation-delay: calc(var(--k) * 0.7s);
  }
  .cloud {
    opacity: 0.7;
  }
  .drop {
    opacity: 0;
    animation: drop 9s ease-in-out infinite;
    animation-delay: calc(var(--k) * 3s);
  }
  .lock {
    transform-box: fill-box;
    transform-origin: center;
    animation: breathe 5s ease-in-out infinite;
  }
  .ring {
    opacity: 0;
    transform-box: fill-box;
    transform-origin: center;
    animation: ring 10s ease-out infinite;
    animation-delay: calc(var(--k) * 2.5s - 0.4s);
  }
  .hop {
    animation: hop 10s ease-in-out infinite;
  }
  .px {
    animation: flick 2.5s steps(1) infinite;
    animation-delay: calc(var(--k) * -0.37s);
  }
  .scan {
    animation: scan 3s ease-in-out infinite alternate;
  }
  .packet {
    opacity: 0;
    animation: packet 4.5s linear infinite;
    animation-delay: calc(var(--k) * 1.5s);
  }
  .pc.l {
    animation: toR 8s ease-in-out infinite;
  }
  .pc.r {
    animation: toL 8s ease-in-out infinite;
  }
  .badge {
    opacity: 0;
    transform-box: fill-box;
    transform-origin: center;
    animation: badge 8s ease-in-out infinite;
  }
  .copy {
    opacity: 0;
    animation: spread 7s ease-out infinite;
    animation-delay: calc(var(--k) * 1.15s);
  }
  .sign {
    stroke-dasharray: 100;
    animation: sign 7s ease-in-out infinite;
  }
  .link {
    stroke-dasharray: 100;
    animation: link 9s ease-in-out infinite;
    animation-delay: calc(var(--k) * 1.2s);
  }
  .qr {
    opacity: 0;
    animation: pop 9s ease-in-out infinite;
    animation-delay: calc(var(--k) * 1.2s);
  }
  .ok {
    opacity: 0;
    animation: pop 9s ease-in-out infinite;
    animation-delay: calc(var(--k) * 1.2s);
  }
  .meter {
    transform-box: fill-box;
    transform-origin: left;
    animation: meter 9s ease-in-out infinite;
  }
  .swap {
    opacity: 0;
    animation: swap 5s ease-in-out infinite;
    animation-delay: calc(var(--k) * 2.5s);
  }
  .heart {
    transform-box: fill-box;
    transform-origin: center;
    animation: beat 2.4s ease-in-out infinite;
  }
  .pull {
    opacity: 0;
    animation: pull 4.5s ease-in-out infinite;
    animation-delay: calc(var(--k) * 1.5s);
  }
  .float-paw {
    opacity: 0.35;
    transform-box: fill-box;
    transform-origin: center;
    transform: rotate(var(--r));
    animation: drift 7s ease-in-out infinite;
    animation-delay: calc(var(--k) * -1.75s);
  }

  @keyframes float {
    50% { transform: translateY(-8px); }
  }
  @keyframes nudge {
    50% { transform: translateX(6px); }
  }
  @keyframes step {
    0%, 100% { opacity: 0; }
    15%, 55% { opacity: 0.85; }
  }
  @keyframes drop {
    0% { opacity: 0; transform: translateY(-6px); }
    12% { opacity: 1; }
    40%, 70% { opacity: 1; transform: translateY(var(--y)); }
    85%, 100% { opacity: 0; transform: translateY(var(--y)); }
  }
  @keyframes breathe {
    50% { transform: scale(1.06); }
  }
  @keyframes ring {
    0% { opacity: 0.9; transform: scale(0.6); }
    18%, 100% { opacity: 0; transform: scale(1.5); }
  }
  @keyframes hop {
    0%, 6% { transform: translate(30px, 110px); }
    19%, 31% { transform: translate(78px, 40px); }
    44%, 56% { transform: translate(128px, 100px); }
    69%, 81% { transform: translate(178px, 36px); }
    94%, 100% { transform: translate(214px, 108px); }
  }
  @keyframes flick {
    0% { opacity: 1; }
    40% { opacity: 0.12; }
    70% { opacity: 1; }
  }
  @keyframes scan {
    from { transform: translateY(-12px); }
    to { transform: translateY(12px); }
  }
  @keyframes packet {
    0% { opacity: 0; transform: translateX(0); }
    15%, 80% { opacity: 1; }
    100% { opacity: 0; transform: translateX(52px); }
  }
  @keyframes toR {
    0%, 15% { transform: translateX(0); }
    40%, 75% { transform: translateX(22px) rotate(-3deg); }
    95%, 100% { transform: translateX(0); }
  }
  @keyframes toL {
    0%, 15% { transform: translateX(0); }
    40%, 75% { transform: translateX(-22px) rotate(3deg); }
    95%, 100% { transform: translateX(0); }
  }
  @keyframes badge {
    0%, 40% { opacity: 0; transform: scale(0.4); }
    50%, 72% { opacity: 1; transform: scale(1); }
    85%, 100% { opacity: 0; transform: scale(0.8); }
  }
  @keyframes spread {
    0% { opacity: 0; transform: translate(0, 0) scale(0.6); }
    20% { opacity: 0.9; }
    100% { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(1); }
  }
  @keyframes sign {
    0%, 10% { stroke-dashoffset: 100; }
    45%, 85% { stroke-dashoffset: 0; }
    100% { stroke-dashoffset: 100; }
  }
  @keyframes link {
    0%, 5% { stroke-dashoffset: 100; }
    20%, 85% { stroke-dashoffset: 0; }
    100% { stroke-dashoffset: 100; }
  }
  @keyframes pop {
    0%, 12% { opacity: 0; transform: translateY(4px); }
    20%, 85% { opacity: 1; transform: translateY(0); }
    100% { opacity: 0; }
  }
  @keyframes meter {
    0%, 8% { transform: scaleX(0.05); }
    60%, 85% { transform: scaleX(1); }
    100% { transform: scaleX(0.05); }
  }
  @keyframes swap {
    0% { opacity: 0; transform: translateX(0); }
    15%, 80% { opacity: 1; }
    100% { opacity: 0; transform: translateX(144px); }
  }
  @keyframes beat {
    0%, 60%, 100% { transform: scale(1); }
    20% { transform: scale(1.15); }
    40% { transform: scale(0.97); }
  }
  @keyframes pull {
    0% { opacity: 0; transform: translate(0, 0); }
    15%, 75% { opacity: 1; }
    100% { opacity: 0; transform: translate(58px, 24px); }
  }
  @keyframes drift {
    50% { opacity: 0.6; transform: rotate(var(--r)) translateY(-5px); }
  }

  /* Reduced motion: no loops, every drawing in its most telling frame. */
  @media (prefers-reduced-motion: reduce) {
    .card :global(*) {
      animation: none !important;
      transition: none !important;
    }
    .step, .drop, .badge { opacity: 1; }
    .drop { transform: translateY(var(--y)); }
    .ring, .packet, .copy, .swap, .pull { opacity: 0; }
    .qr, .ok { opacity: 1; }
    .link { stroke-dashoffset: 0; }
    .hop { transform: translate(128px, 100px); }
    .pc.l { transform: translateX(22px); }
    .pc.r { transform: translateX(-22px); }
    .welcome img { animation: none; }
  }
</style>
