/* ==========================================================================
   OBSCURA — interaction layer
   GSAP + ScrollTrigger + Lenis + Three.js
   --------------------------------------------------------------------------
   Sections:
     0. Setup (smooth scroll, plugins)
     1. Preloader + intro reveal
     2. Hero video scroll-scrub (pinned MP4, lerped currentTime)
     3. Three.js — subtle particle dust over the hero
     4. Split-line text reveals + fade reveals
     5. Parallax media
     6. Feature video scroll-scrub (fetaurevideo.mp4)
     7. Spec counters
     8. Hover FX — tilt cards, cursor glow, magnetic buttons
     9. Custom cursor
   ========================================================================== */

(() => {
  "use strict";

  gsap.registerPlugin(ScrollTrigger);

  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------
     0 · SMOOTH SCROLL (Lenis) wired into GSAP's ticker
  ------------------------------------------------------------------ */
  const lenis = new Lenis({
    duration: 1.25,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
  });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);

  /* ------------------------------------------------------------------
     1 · PRELOADER — tracks hero video loading progress,
     then reveals the page
  ------------------------------------------------------------------ */
  const preloader = document.getElementById("preloader");
  const preloaderBar = document.getElementById("preloaderBar");
  const preloaderPct = document.getElementById("preloaderPct");
  const hero = document.getElementById("hero");
  const heroVideo = document.getElementById("heroVideo");

  let videoReady = false;
  let pageRevealed = false;

  // Eased toward the real loading percentage (set by the video preloader)
  const loadState = { p: 0 };

  function renderLoad() {
    preloaderBar.style.transform = `scaleX(${loadState.p / 100})`;
    preloaderPct.textContent = String(Math.round(loadState.p)).padStart(2, "0");
  }

  // Smoothly chase the real progress instead of jumping per-image
  function setLoadProgress(pct) {
    if (pageRevealed) return;
    gsap.to(loadState, {
      p: pct,
      duration: 0.6,
      ease: "power2.out",
      overwrite: "auto",
      onUpdate: renderLoad,
    });
  }

  gsap.to(".site-logo--preloader", { opacity: 1, duration: 1.4, ease: "power2.out", delay: 0.15 });

  function revealPage() {
    if (pageRevealed) return;
    pageRevealed = true;

    gsap.killTweensOf(loadState);

    gsap.to(loadState, {
      p: 100,
      duration: 0.5,
      ease: "power2.inOut",
      overwrite: "auto",
      onUpdate: renderLoad,
      onComplete: () => {
        const tl = gsap.timeline();
        tl.to(preloader, { opacity: 0, duration: 0.9, ease: "power2.inOut" })
          .set(preloader, { display: "none" })
          // Intro reveal: nav + hero copy rise out of blur
          .to("#nav", { opacity: 1, duration: 1.2, ease: "power2.out" }, "-=0.4")
          .fromTo(
            ".hero__copy--start .hero__campaign-line",
            { opacity: 0, y: 50, filter: "blur(12px)" },
            {
              opacity: 1, y: 0, filter: "blur(0px)",
              duration: 1.5, stagger: 0.14, ease: "power3.out",
            },
            "-=1.0"
          )
          .fromTo(
            ".hero__scroll-hint",
            { opacity: 0 },
            { opacity: 1, duration: 1.2, ease: "power2.out" },
            "-=0.8"
          );
      },
    });
  }

  /* ------------------------------------------------------------------
     2 · HERO VIDEO SCROLL-SCRUB (landingwatch.mp4)
     Pipeline:
       scroll → ScrollTrigger progress → targetTime
       requestAnimationFrame lerps currentTime toward targetTime
       video.currentTime is updated only when the delta is meaningful
  ------------------------------------------------------------------ */
  const HERO_SCROLL_LENGTH = "+=3500";
  const VIDEO_LERP = 0.12;
  const SEEK_THRESHOLD = 0.015;

  let targetTime = 0;
  let currentTime = 0;
  let videoDuration = 0;
  let heroST = null;
  let metadataReady = false;
  let scrubEnabled = true;
  let scrubFailCount = 0;
  let seekPending = false;
  let scrubRafId = 0;
  let videoInitializing = false;

  function updateVideoLoadProgress() {
    if (pageRevealed || !heroVideo || !heroVideo.duration) return;
    if (!heroVideo.buffered.length) return;
    const bufferedEnd = heroVideo.buffered.end(heroVideo.buffered.length - 1);
    setLoadProgress(Math.min(92, (bufferedEnd / heroVideo.duration) * 92));
  }

  function enableAutoplayFallback() {
    if (!scrubEnabled || !heroVideo) return;
    scrubEnabled = false;
    if (scrubRafId) {
      cancelAnimationFrame(scrubRafId);
      scrubRafId = 0;
    }
    hero.classList.add("hero--autoplay");
    heroVideo.loop = false;
    heroVideo.currentTime = 0;
    heroVideo.play().catch(() => {});
  }

  function waitForSeek(video, timeout = 150) {
    return new Promise((resolve) => {
      const done = () => resolve();
      video.addEventListener("seeked", done, { once: true });
      setTimeout(done, timeout);
    });
  }

  async function warmupHeroVideo() {
    if (!heroVideo) return;

    heroVideo.pause();

    // Hidden duplicate primes the browser decode/cache pipeline
    const cacheVideo = document.createElement("video");
    cacheVideo.muted = true;
    cacheVideo.playsInline = true;
    cacheVideo.preload = "auto";
    cacheVideo.src = heroVideo.currentSrc || heroVideo.src;
    cacheVideo.setAttribute("aria-hidden", "true");
    cacheVideo.tabIndex = -1;
    Object.assign(cacheVideo.style, {
      position: "absolute",
      width: "0",
      height: "0",
      opacity: "0",
      pointerEvents: "none",
    });
    heroVideo.parentElement?.appendChild(cacheVideo);
    cacheVideo.load();

    try {
      heroVideo.currentTime = 0.001;
      await waitForSeek(heroVideo);
    } catch {
      /* seek warmup is best-effort */
    }

    heroVideo.pause();
    heroVideo.currentTime = 0;
    targetTime = 0;
    currentTime = 0;
    seekPending = false;
  }

  async function onVideoReady() {
    if (videoReady || videoInitializing) return;
    videoInitializing = true;

    await warmupHeroVideo();

    if (videoReady) return;
    videoReady = true;
    createHeroScrub();
    startScrubLoop();
    revealPage();
  }

  // FALLBACK: video unreachable → breathing gradient, pin still created
  function videoFailed() {
    if (videoReady || pageRevealed) return;
    videoReady = true;
    hero.classList.add("hero--no-video");
    createHeroScrub();
    revealPage();
  }

  function tryInitHero() {
    if (videoReady || pageRevealed || !metadataReady || !heroVideo) return;
    if (!Number.isFinite(heroVideo.duration) || heroVideo.duration <= 0) return;
    onVideoReady();
  }

  function initHeroVideo() {
    if (!heroVideo) {
      videoFailed();
      return;
    }

    heroVideo.loop = false;
    heroVideo.controls = false;
    heroVideo.pause();
    heroVideo.currentTime = 0;

    heroVideo.addEventListener("seeked", () => {
      seekPending = false;
    });

    const onMetadata = () => {
      if (!Number.isFinite(heroVideo.duration) || heroVideo.duration <= 0) return;
      videoDuration = heroVideo.duration;
      metadataReady = true;
      setLoadProgress(72);
      tryInitHero();
    };

    heroVideo.addEventListener("loadedmetadata", onMetadata);
    heroVideo.addEventListener("progress", updateVideoLoadProgress);
    heroVideo.addEventListener("canplaythrough", () => {
      setLoadProgress(92);
      tryInitHero();
    });
    heroVideo.addEventListener("loadeddata", tryInitHero);
    heroVideo.addEventListener("error", videoFailed);

    if (heroVideo.readyState >= 1) onMetadata();

    setTimeout(() => {
      if (!pageRevealed) {
        if (metadataReady || heroVideo.readyState >= 1) onVideoReady();
        else videoFailed();
      }
    }, 5000);

    window.addEventListener("load", () => {
      if (!pageRevealed) tryInitHero();
    }, { once: true });
  }

  initHeroVideo();

  function createHeroScrub() {
    if (heroST) return;
    heroST = ScrollTrigger.create({
      trigger: ".hero-section",
      start: "top top",
      end: HERO_SCROLL_LENGTH,
      pin: true,
      pinSpacing: true,
      scrub: 2,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      refreshPriority: 2,
      onUpdate: (self) => {
        if (videoDuration > 0) {
          targetTime = self.progress * videoDuration;
        }
        heroCopyUpdate(self.progress);
      },
    });
    ScrollTrigger.refresh();
  }

  function scrubTick() {
    scrubRafId = requestAnimationFrame(scrubTick);

    if (!videoReady || !heroVideo || videoDuration <= 0 || !scrubEnabled) return;

    currentTime += (targetTime - currentTime) * VIDEO_LERP;

    if (Math.abs(targetTime - currentTime) < SEEK_THRESHOLD) {
      currentTime = targetTime;
    }

    const delta = Math.abs(heroVideo.currentTime - currentTime);
    if (delta <= SEEK_THRESHOLD || seekPending) return;

    try {
      seekPending = true;
      if (typeof heroVideo.fastSeek === "function") {
        heroVideo.fastSeek(currentTime);
      } else {
        heroVideo.currentTime = currentTime;
      }
    } catch {
      seekPending = false;
      enableAutoplayFallback();
      return;
    }

    if (Math.abs(heroVideo.currentTime - currentTime) > 0.2) {
      scrubFailCount++;
      if (scrubFailCount > 24) enableAutoplayFallback();
    } else {
      scrubFailCount = 0;
    }
  }

  function startScrubLoop() {
    if (scrubRafId) return;
    scrubRafId = requestAnimationFrame(scrubTick);
  }

  /* Hero copy choreography:
     - state 1 (headline) dissolves upward over the first 35% of the pin
     - state 2 (closing line) breathes in during the last 30% */
  const copyStart = document.getElementById("heroCopyStart");
  const copyEnd = document.getElementById("heroCopyEnd");

  function heroCopyUpdate(progress) {
    // State 1: fully visible until 5%, gone by 35%
    const out = gsap.utils.clamp(0, 1, (progress - 0.05) / 0.3);
    gsap.set(copyStart, {
      opacity: 1 - out,
      y: out * -80,
      filter: `blur(${out * 12}px)`,
      pointerEvents: "none",
    });

    // State 2: starts at 65%, fully in at 92%
    const inn = gsap.utils.clamp(0, 1, (progress - 0.65) / 0.27);
    gsap.set(copyEnd, {
      opacity: inn,
      y: (1 - inn) * 70,
      filter: `blur(${(1 - inn) * 12}px)`,
    });
  }
  heroCopyUpdate(0);

  /* ------------------------------------------------------------------
     3 · THREE.JS — drifting particle dust over the hero.
     Deliberately minimal: ~500 points, additive blend, mouse parallax.
     Paused automatically when the hero leaves the viewport.
  ------------------------------------------------------------------ */
  (function initWebGL() {
    if (reducedMotion || typeof THREE === "undefined") return;

    const canvas = document.getElementById("webgl");
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    renderer.setSize(window.innerWidth, window.innerHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      55, window.innerWidth / window.innerHeight, 0.1, 60
    );
    camera.position.z = 9;

    // Particle cloud
    const COUNT = isTouch ? 260 : 520;
    const positions = new Float32Array(COUNT * 3);
    const speeds = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      positions[i * 3 + 0] = (Math.random() - 0.5) * 22;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 13;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 8;
      speeds[i] = 0.12 + Math.random() * 0.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    // Soft round sprite drawn on a tiny canvas (no texture asset needed).
    // Bright, tight core with a glow falloff = shinier specks.
    const spriteCanvas = document.createElement("canvas");
    spriteCanvas.width = spriteCanvas.height = 64;
    const ctx = spriteCanvas.getContext("2d");
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255, 250, 238, 1)");
    grad.addColorStop(0.18, "rgba(240, 228, 200, 0.85)");
    grad.addColorStop(0.5, "rgba(220, 205, 170, 0.3)");
    grad.addColorStop(1, "rgba(220, 205, 170, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const sprite = new THREE.CanvasTexture(spriteCanvas);

    const mat = new THREE.PointsMaterial({
      size: 0.16,
      map: sprite,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    scene.add(points);

    // Mouse parallax (eased)
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    window.addEventListener("mousemove", (e) => {
      mouse.tx = (e.clientX / window.innerWidth - 0.5) * 2;
      mouse.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    });

    let heroVisible = true;
    ScrollTrigger.create({
      trigger: hero,
      start: "top bottom",
      end: "bottom+=3500 top",
      onToggle: (self) => (heroVisible = self.isActive),
    });

    const clock = new THREE.Clock();
    gsap.ticker.add(() => {
      if (!heroVisible) return;
      const t = clock.getElapsedTime();

      // Slow drift upward, wrapping around
      const pos = geo.attributes.position.array;
      for (let i = 0; i < COUNT; i++) {
        pos[i * 3 + 1] += speeds[i] * 0.0035;
        if (pos[i * 3 + 1] > 7) pos[i * 3 + 1] = -7;
      }
      geo.attributes.position.needsUpdate = true;

      points.rotation.y = Math.sin(t * 0.05) * 0.12;
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      camera.position.x = mouse.x * 0.5;
      camera.position.y = -mouse.y * 0.35;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
    });

    window.addEventListener("resize", () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  })();

  /* ------------------------------------------------------------------
     4 · TEXT REVEALS
     .split-lines → wraps each rendered line, slides it up out of a mask
     .reveal-fade → simple blur/fade/rise
  ------------------------------------------------------------------ */
  function splitIntoLines(el) {
    const original = el.textContent.trim().replace(/\s+/g, " ");
    const words = original.split(" ");
    el.innerHTML = words
      .map((w) => `<span class="sw" style="display:inline-block">${w}</span>`)
      .join(" ");

    // Group words into visual lines by their offsetTop
    const spans = Array.from(el.querySelectorAll(".sw"));
    const lines = [];
    let lastTop = null;
    spans.forEach((s) => {
      if (s.offsetTop !== lastTop) {
        lines.push([]);
        lastTop = s.offsetTop;
      }
      lines[lines.length - 1].push(s.textContent);
    });

    el.innerHTML = lines
      .map(
        (line) =>
          `<span class="line"><span class="line-inner">${line.join(" ")}</span></span>`
      )
      .join("");
    return el.querySelectorAll(".line-inner");
  }

  function buildTextReveals() {
    document.querySelectorAll(".split-lines").forEach((el) => {
      const lines = splitIntoLines(el);
      gsap.fromTo(
        lines,
        { yPercent: 115, opacity: 0, filter: "blur(6px)" },
        {
          yPercent: 0, opacity: 1, filter: "blur(0px)",
          duration: 1.4,
          stagger: 0.12,
          ease: "power4.out",
          scrollTrigger: { trigger: el, start: "top 82%" },
        }
      );
    });

    gsap.utils.toArray(".reveal-fade").forEach((el) => {
      gsap.fromTo(
        el,
        { opacity: 0, y: 50, filter: "blur(8px)" },
        {
          opacity: 1, y: 0, filter: "blur(0px)",
          duration: 1.5,
          ease: "power3.out",
          scrollTrigger: { trigger: el, start: "top 85%" },
        }
      );
    });
  }

  // Wait for fonts so line-splitting measures the real layout
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(buildTextReveals);
  } else {
    window.addEventListener("load", buildTextReveals);
  }

  /* ------------------------------------------------------------------
     5 · PARALLAX MEDIA — placeholder images drift slower than scroll
  ------------------------------------------------------------------ */
  gsap.utils.toArray("[data-parallax]").forEach((el) => {
    gsap.fromTo(
      el,
      { yPercent: -8, scale: 1.12 },
      {
        yPercent: 8, scale: 1.12,
        ease: "none",
        scrollTrigger: {
          trigger: el.closest("section") || el,
          start: "top bottom",
          end: "bottom top",
          scrub: 0.6,
        },
      }
    );
  });

  // Softer parallax for the spec columns (alternating directions)
  gsap.utils.toArray("[data-parallax-soft]").forEach((el, i) => {
    gsap.fromTo(
      el,
      { y: i % 2 === 0 ? 50 : 90 },
      {
        y: i % 2 === 0 ? -30 : -60,
        ease: "none",
        scrollTrigger: {
          trigger: "#specs",
          start: "top bottom",
          end: "bottom top",
          scrub: 0.8,
        },
      }
    );
  });

  // Staggered entrance for bento + product cards
  [["#craft .bento__card", "#craft"], ["#collection .product", "#collection"]].forEach(
    ([sel, trigger]) => {
      gsap.fromTo(
        sel,
        { opacity: 0, y: 70 },
        {
          opacity: 1, y: 0,
          duration: 1.3,
          stagger: 0.12,
          ease: "power3.out",
          scrollTrigger: { trigger, start: "top 70%" },
        }
      );
    }
  );

  /* ------------------------------------------------------------------
     WATCH SELECTION — pinned scroll-scrub crossfade
       0–35%  : Watch One (BRUSHED) held
       35–75% : long, eased crossfade (opacity + blur + scale)
       75–100%: Watch Two (CHARBONNE) held
     The wide 40% transition zone + per-tween easing is what removes the
     "stuck/jump" feel. Buttons stay clickable; active state follows scroll.
  ------------------------------------------------------------------ */
  if (document.querySelector(".watch-selector-section")) {
    const slideOne = document.querySelector('.selector__slide[data-slide="0"]');
    const slideTwo = document.querySelector('.selector__slide[data-slide="1"]');
    const mediaOne = slideOne.querySelector(".selector__media");
    const mediaTwo = slideTwo.querySelector(".selector__media");
    const buttons = gsap.utils.toArray(".selector__btn");
    const selectorCapsule = document.getElementById("selectorCapsule");

    // initial states — Watch One visible, Watch Two hidden behind it.
    // force3D keeps every layer on the GPU so there's no rasterize hitch.
    gsap.set([slideOne, slideTwo, mediaOne, mediaTwo], { force3D: true });
    gsap.set(slideOne, { opacity: 1, filter: "blur(0px)" });
    gsap.set(slideTwo, { opacity: 0, filter: "blur(12px)" });
    gsap.set(mediaOne, { scale: 1.04 });
    gsap.set(mediaTwo, { scale: 1.1 });

    function setActiveButton(index) {
      buttons.forEach((btn, i) => {
        btn.classList.toggle("is-active", i === index);
        btn.setAttribute("aria-selected", i === index ? "true" : "false");
      });
      if (selectorCapsule) {
        selectorCapsule.style.transform = index === 0 ? "translateX(0)" : "translateX(100%)";
      }
    }

    setActiveButton(0);

    // INDEPENDENT ScrollTrigger — targets ONLY the watch selector section,
    // pins the section itself, and activates only when it reaches the top
    // (i.e. after the hero pin has fully ended). Not shared with the hero.
    const selTl = gsap.timeline({
      defaults: { ease: "none", force3D: true },
      scrollTrigger: {
        trigger: ".watch-selector-section",
        start: "top top",
        end: "+=220%",        // a touch longer => the crossfade has more room
        pin: true,            // pin the section block itself
        pinSpacing: true,
        scrub: 1,             // 1s catch-up smoothing on the scrub itself
        anticipatePin: 1,
        invalidateOnRefresh: true,
        // lower priority => refreshes AFTER the hero, so its start position
        // is measured with the hero's pin-spacer already accounted for
        refreshPriority: 1,
        // flip the active button at the visual midpoint of the crossfade
        onUpdate: (self) => setActiveButton(self.progress >= 0.55 ? 1 : 0),
      },
    });

    // Long eased crossfade across 35%–75% of the timeline.
    // Each property eases independently (sine.inOut) so even under a linear
    // scrub the blend accelerates in and settles out — no abrupt step.
    const CF_START = 0.35; // crossfade begins
    const CF_DUR = 0.4;    // crossfade length (ends at 0.75)
    selTl
      .to(slideOne, { opacity: 0, duration: CF_DUR, ease: "power1.in" }, CF_START)
      .to(slideOne, { filter: "blur(12px)", duration: CF_DUR, ease: "sine.in" }, CF_START)
      .to(mediaOne, { scale: 1.1, duration: CF_DUR, ease: "sine.inOut" }, CF_START)
      .to(slideTwo, { opacity: 1, duration: CF_DUR, ease: "power1.out" }, CF_START)
      .to(slideTwo, { filter: "blur(0px)", duration: CF_DUR, ease: "sine.out" }, CF_START)
      .to(mediaTwo, { scale: 1.04, duration: CF_DUR, ease: "sine.inOut" }, CF_START)
      // pad the timeline to a full 1.0 so the hold zones (0–0.35, 0.75–1.0)
      // exist and the section stays pinned through them
      .to({}, { duration: 0.25 }, CF_START + CF_DUR);

    // Buttons remain clickable — clicking tweens the same scroll position
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const index = Number(btn.dataset.slide);
        const st = selTl.scrollTrigger;
        const target = st.start + (st.end - st.start) * (index === 0 ? 0.15 : 0.85);
        lenis.scrollTo(target, { duration: 1.2 });
      });
    });

    // gentle entrance for the buttons
    gsap.fromTo(
      "#selector .selector__nav",
      { opacity: 0, y: 30 },
      {
        opacity: 1, y: 0,
        duration: 1.2,
        ease: "power3.out",
        scrollTrigger: { trigger: "#selector", start: "top 65%" },
      }
    );
  }

  /* ------------------------------------------------------------------
     ARTISTS COLLABORATION — carousel + scroll-triggered story text
  ------------------------------------------------------------------ */
  if (document.querySelector("#sheet")) {
    const storyEl = document.getElementById("collaborationStory");

    /* ARTIST BACKGROUND VIDEO START */
    const sheetVideo = document.querySelector(".sheet__video");
    if (sheetVideo) {
      sheetVideo.play().catch(() => {});
    }
    /* ARTIST BACKGROUND VIDEO END */

    ScrollTrigger.create({
      trigger: "#sheet",
      start: "top bottom",
      end: "bottom top",
      onEnter: () => document.body.classList.add("on-light"),
      onLeave: () => document.body.classList.remove("on-light"),
      onEnterBack: () => document.body.classList.add("on-light"),
      onLeaveBack: () => document.body.classList.remove("on-light"),
    });

    /* Artist carousel — manual editorial card */
    const carousel = document.getElementById("artistCarousel");
    if (carousel) {
      const imageSlides = gsap.utils.toArray(".carousel__viewport--images .carousel__slide", carousel);
      const copySlides = gsap.utils.toArray(".carousel__viewport--copy .carousel__slide", carousel);
      const dots = gsap.utils.toArray(".carousel__dot", carousel);
      const prevBtn = carousel.querySelector(".carousel__arrow--prev");
      const nextBtn = carousel.querySelector(".carousel__arrow--next");
      let current = 0;
      let transitioning = false;

      function setDots(index) {
        dots.forEach((dot, i) => {
          dot.classList.toggle("is-active", i === index);
          dot.setAttribute("aria-selected", i === index ? "true" : "false");
        });
      }

      function animatePair(fromIdx, toIdx, forward) {
        const fromImg = imageSlides[fromIdx];
        const toImg = imageSlides[toIdx];
        const fromCopy = copySlides[fromIdx];
        const toCopy = copySlides[toIdx];
        const offset = forward ? 20 : -20;

        gsap.set(toImg, {
          visibility: "visible",
          pointerEvents: "none",
          position: "absolute",
          inset: 0,
          opacity: 0,
          x: offset,
        });
        gsap.set(toCopy, {
          visibility: "visible",
          pointerEvents: "none",
          position: "absolute",
          inset: 0,
          opacity: 0,
          y: 12,
        });

        return gsap.timeline({
          defaults: { duration: 0.55, ease: "power2.inOut" },
          onComplete: () => {
            fromImg.classList.remove("is-active");
            toImg.classList.add("is-active");
            fromCopy.classList.remove("is-active");
            toCopy.classList.add("is-active");
            gsap.set([fromImg, toImg, fromCopy, toCopy], { clearProps: "all" });
            current = toIdx;
            setDots(current);
            transitioning = false;
          },
        })
          .to(fromImg, { opacity: 0, x: -offset }, 0)
          .to(toImg, { opacity: 1, x: 0 }, 0)
          .to(fromCopy, { opacity: 0, y: -8 }, 0)
          .to(toCopy, { opacity: 1, y: 0 }, 0);
      }

      function goToDirection(next, forward) {
        if (transitioning || next === current) return;
        transitioning = true;
        animatePair(current, next, forward);
      }

      function goTo(index) {
        const next = ((index % imageSlides.length) + imageSlides.length) % imageSlides.length;
        if (next === current) return;
        goToDirection(next, next > current);
      }

      dots.forEach((dot, i) => {
        dot.addEventListener("click", () => goTo(i));
      });
      if (prevBtn) {
        prevBtn.addEventListener("click", () => {
          const next = (current - 1 + imageSlides.length) % imageSlides.length;
          goToDirection(next, false);
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener("click", () => {
          const next = (current + 1) % imageSlides.length;
          goToDirection(next, true);
        });
      }

      setDots(0);
    }

    /* Scroll-triggered story reveal — word by word, grey → gold */
    if (storyEl) {
      const FADED = { opacity: 0.42, color: "#d2d2d2" };
      const GOLD = { opacity: 1, color: "#c8a96a" };
      const paragraphs = storyEl.querySelectorAll(".collaboration__paragraph");
      const wordEls = [];

      paragraphs.forEach((p) => {
        const words = p.textContent.trim().split(/\s+/).filter(Boolean);
        p.textContent = "";
        words.forEach((word, i) => {
          const span = document.createElement("span");
          span.className = "story-word";
          span.textContent = word + (i < words.length - 1 ? " " : "");
          p.appendChild(span);
          wordEls.push(span);
        });
      });

      const totalWords = wordEls.length;

      function setWordState(word, reveal) {
        const t = gsap.utils.clamp(0, 1, reveal);
        gsap.set(word, {
          opacity: gsap.utils.interpolate(FADED.opacity, GOLD.opacity, t),
          color: gsap.utils.interpolate(FADED.color, GOLD.color, t),
        });
      }

      function updateReveal(progress) {
        const p = gsap.utils.clamp(0, 1, progress);
        wordEls.forEach((word, i) => {
          setWordState(word, p * totalWords - i);
        });
      }

      if (reducedMotion) {
        wordEls.forEach((word) => gsap.set(word, GOLD));
      } else {
        updateReveal(0);
        ScrollTrigger.create({
          trigger: ".collaboration__story",
          start: "top 85%",
          end: "+=160%",
          scrub: true,
          onUpdate: (self) => updateReveal(self.progress),
        });
      }
    }
  }

  /* ------------------------------------------------------------------
     4 · SECONDE MAJEURE — split showcase
  ------------------------------------------------------------------ */
  const seconde = document.getElementById("seconde");
  if (seconde) {
    const secondeContent = document.getElementById("secondeContent");
    const secondeCursor = document.getElementById("secondeTextCursor");
    const secondeVisual = document.getElementById("secondeVisual");
    const secondeSlides = gsap.utils.toArray(".seconde__slide", seconde);
    const secondeBtns = gsap.utils.toArray(".seconde__btn", seconde);
    const secondeCapsule = document.getElementById("secondeCapsule");
    let secondeCurrent = 0;
    let secondeSwitching = false;

    /* Line-by-line scroll reveal */
    const revealLines = gsap.utils.toArray("#seconde .reveal-line");
    if (!reducedMotion) {
      revealLines.forEach((line) => {
        gsap.fromTo(
          line,
          { opacity: 0.12, y: 28 },
          {
            opacity: 1,
            y: 0,
            ease: "none",
            scrollTrigger: {
              trigger: line,
              start: "top 88%",
              end: "top 62%",
              scrub: 0.6,
            },
          }
        );
      });

      if (secondeVisual) {
        gsap.fromTo(
          secondeVisual,
          { opacity: 0, scale: 1.05 },
          {
            opacity: 1,
            scale: 1,
            duration: 1.4,
            ease: "power3.out",
            scrollTrigger: { trigger: "#seconde", start: "top 75%" },
          }
        );
      }
    } else {
      gsap.set(revealLines, { opacity: 1, y: 0 });
      if (secondeVisual) gsap.set(secondeVisual, { opacity: 1, scale: 1 });
    }

    /* Watch image switcher — manual liquid glass */
    function setSecondeOption(index) {
      secondeBtns.forEach((btn, i) => {
        btn.classList.toggle("is-active", i === index);
        btn.setAttribute("aria-selected", i === index ? "true" : "false");
      });
      if (secondeCapsule) {
        secondeCapsule.style.transform = index === 0 ? "translateX(0)" : "translateX(100%)";
      }
    }

    function switchSecondeImage(index) {
      if (secondeSwitching || index === secondeCurrent) return;
      secondeSwitching = true;
      const from = secondeSlides[secondeCurrent];
      const to = secondeSlides[index];
      const fromImg = from.querySelector("img");
      const toImg = to.querySelector("img");

      gsap.set(to, { visibility: "visible", position: "absolute", inset: 0, opacity: 0 });
      gsap.set(toImg, { scale: 1.05 });

      gsap.timeline({
        defaults: { duration: 0.7, ease: "power2.inOut" },
        onComplete: () => {
          from.classList.remove("is-active");
          to.classList.add("is-active");
          gsap.set(from, { clearProps: "all" });
          gsap.set(to, { clearProps: "all" });
          gsap.set([fromImg, toImg], { clearProps: "transform" });
          secondeCurrent = index;
          setSecondeOption(index);
          secondeSwitching = false;
        },
      })
        .to(from, { opacity: 0 }, 0)
        .to(fromImg, { scale: 1.06 }, 0)
        .to(to, { opacity: 1 }, 0)
        .to(toImg, { scale: 1 }, 0);
    }

    setSecondeOption(0);
    secondeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        switchSecondeImage(Number(btn.dataset.index));
      });
    });

    /* Custom text-area cursor */
    if (!isTouch && secondeContent && secondeCursor && window.matchMedia("(pointer: fine)").matches) {
      const ring = document.getElementById("cursorRing");
      const dot = document.getElementById("cursorDot");
      const cursorX = gsap.quickTo(secondeCursor, "left", { duration: 0.5, ease: "power3.out" });
      const cursorY = gsap.quickTo(secondeCursor, "top", { duration: 0.5, ease: "power3.out" });

      secondeContent.addEventListener("mouseenter", () => {
        secondeContent.classList.add("is-cursor-active");
        if (ring) ring.style.opacity = "0";
        if (dot) dot.style.opacity = "0";
      });
      secondeContent.addEventListener("mouseleave", () => {
        secondeContent.classList.remove("is-cursor-active");
        if (ring) ring.style.opacity = "";
        if (dot) dot.style.opacity = "";
      });
      secondeContent.addEventListener("mousemove", (e) => {
        cursorX(e.clientX);
        cursorY(e.clientY);
      });
    }
  }

  /* ------------------------------------------------------------------
     5 · EXCLUSIVE FINISHING — dual video + liquid glass selector
  ------------------------------------------------------------------ */
  const finishing = document.getElementById("finishing");
  if (finishing) {
    const finishingVideos = gsap.utils.toArray(".finishing__video", finishing);
    const finishingOpts = gsap.utils.toArray(".finishing__opt", finishing);
    const finishingCapsule = document.getElementById("finishingCapsule");
    let finishingCurrent = 0;
    let finishingSwitching = false;

    finishingVideos.forEach((video) => {
      video.loop = false;
      video.addEventListener("ended", () => {
        video.pause();
        if (video.duration && Number.isFinite(video.duration)) {
          video.currentTime = Math.max(0, video.duration - 0.001);
        }
      });
    });

    function playFinishingVideoOnce(index) {
      const video = finishingVideos[index];
      if (!video) return;

      finishingVideos.forEach((v, i) => {
        if (i !== index) v.pause();
      });

      video.currentTime = 0;
      video.play().catch(() => {});
    }

    function setFinishingOption(index) {
      finishingOpts.forEach((btn, i) => {
        btn.classList.toggle("is-active", i === index);
        btn.setAttribute("aria-selected", i === index ? "true" : "false");
      });
      if (finishingCapsule) {
        finishingCapsule.style.transform = index === 0 ? "translateX(0)" : "translateX(100%)";
      }
    }

    function switchFinishingVideo(index) {
      if (finishingSwitching || index === finishingCurrent) return;
      finishingSwitching = true;

      const from = finishingVideos[finishingCurrent];
      const to = finishingVideos[index];

      from.pause();
      to.currentTime = 0;
      to.play().catch(() => {});

      gsap.set(to, { visibility: "visible", opacity: 0, scale: 1.04 });
      gsap.timeline({
        defaults: { duration: 0.7, ease: "power2.inOut" },
        onComplete: () => {
          from.classList.remove("is-active");
          to.classList.add("is-active");
          from.pause();
          gsap.set(from, { clearProps: "all" });
          gsap.set(to, { clearProps: "all" });
          finishingCurrent = index;
          setFinishingOption(index);
          finishingSwitching = false;
        },
      })
        .to(from, { opacity: 0, scale: 1.03 }, 0)
        .to(to, { opacity: 1, scale: 1 }, 0);
    }

    setFinishingOption(0);
    finishingOpts.forEach((btn) => {
      btn.addEventListener("click", () => {
        switchFinishingVideo(Number(btn.dataset.index));
      });
    });

    ScrollTrigger.create({
      trigger: "#finishing",
      start: "top 75%",
      onEnter: () => playFinishingVideoOnce(finishingCurrent),
      onEnterBack: () => playFinishingVideoOnce(finishingCurrent),
    });

    /* Subtle entrance for video panel */
    if (!reducedMotion) {
      gsap.fromTo(
        "#finishingVideoStage",
        { opacity: 0, scale: 1.04 },
        {
          opacity: 1,
          scale: 1,
          duration: 1.4,
          ease: "power3.out",
          scrollTrigger: { trigger: "#finishing", start: "top 75%" },
        }
      );
    }
  }

  /* ------------------------------------------------------------------
     6 · FEATURE VIDEO — scroll-scrub (fetaurevideo.mp4)
     Independent scrub engine — same pattern as hero, separate state.
  ------------------------------------------------------------------ */
  const featuresSection = document.getElementById("features");
  const featureVideo = document.getElementById("featureVideo");

  if (featuresSection && featureVideo) {
    const FEATURE_SCROLL_LENGTH = "+=4000";
    const FEATURE_LERP = 0.12;
    const FEATURE_SEEK_THRESHOLD = 0.015;

    let featureTargetTime = 0;
    let featureCurrentTime = 0;
    let featureVideoDuration = 0;
    let featureST = null;
    let featureMetadataReady = false;
    let featureScrubEnabled = true;
    let featureSeekPending = false;
    let featureScrubRafId = 0;
    let featureVideoReady = false;
    let featureVideoInitializing = false;

    async function warmupFeatureVideo() {
      featureVideo.pause();

      const cacheVideo = document.createElement("video");
      cacheVideo.muted = true;
      cacheVideo.playsInline = true;
      cacheVideo.preload = "auto";
      cacheVideo.src = featureVideo.currentSrc || featureVideo.src;
      cacheVideo.setAttribute("aria-hidden", "true");
      cacheVideo.tabIndex = -1;
      Object.assign(cacheVideo.style, {
        position: "absolute",
        width: "0",
        height: "0",
        opacity: "0",
        pointerEvents: "none",
      });
      featureVideo.parentElement?.appendChild(cacheVideo);
      cacheVideo.load();

      try {
        featureVideo.currentTime = 0.001;
        await waitForSeek(featureVideo);
      } catch {
        /* best-effort warmup */
      }

      featureVideo.pause();
      featureVideo.currentTime = 0;
      featureTargetTime = 0;
      featureCurrentTime = 0;
      featureSeekPending = false;
    }

    function createFeatureScrub() {
      if (featureST) return;
      featureST = ScrollTrigger.create({
        trigger: featuresSection,
        start: "top top",
        end: FEATURE_SCROLL_LENGTH,
        pin: true,
        pinSpacing: true,
        scrub: 2,
        anticipatePin: 1,
        invalidateOnRefresh: true,
        refreshPriority: 1,
        onUpdate: (self) => {
          if (featureVideoDuration > 0) {
            featureTargetTime = self.progress * featureVideoDuration;
          }
        },
        onEnter: () => document.body.classList.add("on-light"),
        onLeave: () => document.body.classList.remove("on-light"),
        onEnterBack: () => document.body.classList.add("on-light"),
        onLeaveBack: () => document.body.classList.remove("on-light"),
      });
      ScrollTrigger.refresh();
    }

    function featureScrubTick() {
      featureScrubRafId = requestAnimationFrame(featureScrubTick);

      if (!featureVideoReady || featureVideoDuration <= 0 || !featureScrubEnabled) return;

      featureCurrentTime += (featureTargetTime - featureCurrentTime) * FEATURE_LERP;

      if (Math.abs(featureTargetTime - featureCurrentTime) < FEATURE_SEEK_THRESHOLD) {
        featureCurrentTime = featureTargetTime;
      }

      const delta = Math.abs(featureVideo.currentTime - featureCurrentTime);
      if (delta <= FEATURE_SEEK_THRESHOLD || featureSeekPending) return;

      try {
        featureSeekPending = true;
        if (typeof featureVideo.fastSeek === "function") {
          featureVideo.fastSeek(featureCurrentTime);
        } else {
          featureVideo.currentTime = featureCurrentTime;
        }
      } catch {
        featureSeekPending = false;
      }
    }

    function startFeatureScrubLoop() {
      if (featureScrubRafId) return;
      featureScrubRafId = requestAnimationFrame(featureScrubTick);
    }

    async function onFeatureVideoReady() {
      if (featureVideoReady || featureVideoInitializing) return;
      featureVideoInitializing = true;

      await warmupFeatureVideo();

      if (featureVideoReady) return;
      featureVideoReady = true;
      createFeatureScrub();
      startFeatureScrubLoop();
    }

    function onFeatureVideoFailed() {
      if (featureVideoReady) return;
      featureVideoReady = true;
      featuresSection.classList.add("features--no-video");
      createFeatureScrub();
    }

    function tryInitFeatureVideo() {
      if (featureVideoReady || !featureMetadataReady) return;
      if (!Number.isFinite(featureVideo.duration) || featureVideo.duration <= 0) return;
      onFeatureVideoReady();
    }

    featureVideo.loop = false;
    featureVideo.controls = false;
    featureVideo.pause();
    featureVideo.currentTime = 0;

    featureVideo.addEventListener("seeked", () => {
      featureSeekPending = false;
    });

    const onFeatureMetadata = () => {
      if (!Number.isFinite(featureVideo.duration) || featureVideo.duration <= 0) return;
      featureVideoDuration = featureVideo.duration;
      featureMetadataReady = true;
      tryInitFeatureVideo();
    };

    featureVideo.addEventListener("loadedmetadata", onFeatureMetadata);
    featureVideo.addEventListener("canplaythrough", tryInitFeatureVideo);
    featureVideo.addEventListener("loadeddata", tryInitFeatureVideo);
    featureVideo.addEventListener("error", onFeatureVideoFailed);

    if (featureVideo.readyState >= 1) onFeatureMetadata();

    setTimeout(() => {
      if (!featureVideoReady) {
        if (featureMetadataReady || featureVideo.readyState >= 1) onFeatureVideoReady();
        else onFeatureVideoFailed();
      }
    }, 5000);
  } else if (featuresSection) {
    ScrollTrigger.create({
      trigger: featuresSection,
      start: "top bottom",
      end: "bottom top",
      onEnter: () => document.body.classList.add("on-light"),
      onLeave: () => document.body.classList.remove("on-light"),
      onEnterBack: () => document.body.classList.add("on-light"),
      onLeaveBack: () => document.body.classList.remove("on-light"),
    });
  }

  /* ------------------------------------------------------------------
     7 · SPEC COUNTERS — numbers count up when the section enters
  ------------------------------------------------------------------ */
  gsap.utils.toArray(".count").forEach((el) => {
    const target = parseFloat(el.dataset.target);
    const state = { v: 0 };
    gsap.to(state, {
      v: target,
      duration: 2.2,
      ease: "power3.out",
      scrollTrigger: { trigger: "#specs", start: "top 75%" },
      onUpdate: () => (el.textContent = Math.round(state.v)),
    });
  });

  /* ------------------------------------------------------------------
     7 · HOVER FX (desktop only)
     - tilt-card: subtle 3D tilt toward the cursor
     - --mx/--my: feed the CSS radial glow that follows the cursor
     - magnetic: buttons gently pulled toward the pointer
  ------------------------------------------------------------------ */
  if (!isTouch && !reducedMotion) {
    document.querySelectorAll(".tilt-card").forEach((card) => {
      const rx = gsap.quickTo(card, "rotationX", { duration: 0.7, ease: "power3.out" });
      const ry = gsap.quickTo(card, "rotationY", { duration: 0.7, ease: "power3.out" });
      gsap.set(card, { transformPerspective: 900 });

      card.addEventListener("mousemove", (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;   // 0 → 1
        const py = (e.clientY - r.top) / r.height;
        ry((px - 0.5) * 6);    // tilt left/right
        rx(-(py - 0.5) * 6);   // tilt up/down
        card.style.setProperty("--mx", `${px * 100}%`);
        card.style.setProperty("--my", `${py * 100}%`);
      });
      card.addEventListener("mouseleave", () => {
        rx(0);
        ry(0);
      });
    });

    document.querySelectorAll(".magnetic").forEach((btn) => {
      const inner = btn.querySelector(".magnetic__inner") || btn;
      const xTo = gsap.quickTo(inner, "x", { duration: 0.6, ease: "power3.out" });
      const yTo = gsap.quickTo(inner, "y", { duration: 0.6, ease: "power3.out" });

      btn.addEventListener("mousemove", (e) => {
        const r = btn.getBoundingClientRect();
        xTo((e.clientX - (r.left + r.width / 2)) * 0.35);
        yTo((e.clientY - (r.top + r.height / 2)) * 0.35);
      });
      btn.addEventListener("mouseleave", () => {
        xTo(0);
        yTo(0);
      });
    });
  }

  /* ------------------------------------------------------------------
     8 · CUSTOM CURSOR — dot follows instantly, ring lags behind
  ------------------------------------------------------------------ */
  if (!isTouch && window.matchMedia("(pointer: fine)").matches) {
    document.body.classList.add("has-cursor");
    const dot = document.getElementById("cursorDot");
    const ring = document.getElementById("cursorRing");

    const dotX = gsap.quickTo(dot, "x", { duration: 0.08, ease: "power2.out" });
    const dotY = gsap.quickTo(dot, "y", { duration: 0.08, ease: "power2.out" });
    const ringX = gsap.quickTo(ring, "x", { duration: 0.45, ease: "power3.out" });
    const ringY = gsap.quickTo(ring, "y", { duration: 0.45, ease: "power3.out" });

    window.addEventListener("mousemove", (e) => {
      dotX(e.clientX); dotY(e.clientY);
      ringX(e.clientX); ringY(e.clientY);
    });

    document.querySelectorAll("[data-cursor='hover']").forEach((el) => {
      el.addEventListener("mouseenter", () => ring.classList.add("is-hover"));
      el.addEventListener("mouseleave", () => ring.classList.remove("is-hover"));
    });
  }

  /* ------------------------------------------------------------------
     Anchor links — route through Lenis for a smooth glide
  ------------------------------------------------------------------ */
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href");
      if (id.length > 1 && document.querySelector(id)) {
        e.preventDefault();
        lenis.scrollTo(id, { offset: 0, duration: 1.8 });
      }
    });
  });

  // Keep ScrollTrigger measurements fresh
  window.addEventListener("resize", () => ScrollTrigger.refresh());
  // Final re-measure once all assets (hero video + watch images) have
  // loaded, so the hero pin spacer is fully accounted for before the
  // watch-selector pin computes its start position. Guarantees the two
  // pinned sections never overlap.
  window.addEventListener("load", () => ScrollTrigger.refresh());
})();
