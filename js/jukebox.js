// Gallery: photos in a CD-selection style carousel. The selected photo faces you;
// the rest are angled away on both sides. Click a side photo (or use the arrows, swipe,
// trackpad or keyboard) to bring it to the front. Click the front photo to open it in a panel with its story.
const OPEN_MS = 650;
const EASING = 'cubic-bezier(0.16, 1, 0.3, 1)'; // matches the site's --easing

export default function jukebox (root) {
	if (!root) {
		return;
	}

	const rack = root.querySelector('.jukebox-rack');
	const items = [...rack.children];
	const now = root.querySelector('.jukebox-now');
	const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	let active = 0; // start at the first photo (left-aligned)

	// ---------- Rack layout ----------
	// Phones: the front photo is centred (CSS puts it in the middle), others on both sides
	const centred = window.matchMedia('(max-width: 50rem)');

	const layout = () => {
		const w = items[0].offsetWidth;
		// Make room on the left for up to 2 earlier photos, so the row stays left-aligned
		const before = Math.min(active, 2);
		const shift = (before && !centred.matches) ? (w * 0.66 + (before - 1) * w * 0.28 + w * 0.25) - w * 0.5 : 0;

		items.forEach((li, i) => {
			const d = i - active;
			const a = Math.abs(d);
			const side = Math.sign(d);
			let transform = `translateX(${shift}px) translateZ(0)`;

			if (d !== 0) {
				const x = shift + side * (w * 0.66 + (a - 1) * w * 0.28);
				const z = -w * 0.45 - (a - 1) * w * 0.08;
				transform = `translateX(${x}px) translateZ(${z}px) rotateY(${-side * 60}deg)`;
			}

			li.style.transform = transform;
			li.style.zIndex = 100 - a;
			// Carousel is left-aligned: only a couple of earlier photos fit on the left,
			// more upcoming ones preview on the right. Further ones fade out gently.
			const hidden = centred.matches ? a > 3 : (d < -2 || d > 9);
			// Phones have no edge fade, so the side photos fade more steeply
			li.style.opacity = hidden ? 0 : (centred.matches ? [1, 0.75, 0.4, 0.15][a] : Math.max(0.3, 1 - a * 0.1));
			li.style.pointerEvents = hidden ? 'none' : '';
			li.classList.toggle('is-active', d === 0);
			li.querySelector('.disc').tabIndex = d === 0 ? 0 : -1;
		});

		now.textContent = items[active].querySelector('.disc-caption').textContent;
	};

	const go = i => {
		active = Math.max(0, Math.min(items.length - 1, i));
		layout();
	};


	root.addEventListener('keydown', e => {
		if (e.key === 'ArrowLeft') { go(active - 1); e.preventDefault(); }
		if (e.key === 'ArrowRight') { go(active + 1); e.preventDefault(); }
	});

	// Trackpad: sideways scroll flips through discs (vertical scroll still scrolls the page)
	let wheelAcc = 0;
	let wheelTimer;
	rack.addEventListener('wheel', e => {
		if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) {
			return;
		}

		e.preventDefault();
		wheelAcc += e.deltaX;
		clearTimeout(wheelTimer);
		wheelTimer = setTimeout(() => { wheelAcc = 0; }, 150);

		if (Math.abs(wheelAcc) > 60) {
			go(active + Math.sign(wheelAcc));
			wheelAcc = 0;
		}
	}, { passive: false });

	// Swipe / drag
	let startX = null;
	let dragged = false;
	rack.addEventListener('pointerdown', e => { startX = e.clientX; dragged = false; });
	rack.addEventListener('pointermove', e => {
		if (startX === null) {
			return;
		}

		const dx = e.clientX - startX;

		if (Math.abs(dx) > 50) {
			go(active - Math.sign(dx));
			startX = e.clientX;
			dragged = true;
		}
	});
	window.addEventListener('pointerup', () => { startX = null; });
	window.addEventListener('pointercancel', () => { startX = null; });

	// Clicks: side disc -> bring to front, front disc -> open
	items.forEach((li, i) => {
		li.querySelector('.disc').addEventListener('click', () => {
			if (dragged) {
				dragged = false;
				return;
			}

			if (i === active) {
				openPhoto(li);
			}
			else {
				go(i);
			}
		});
	});

	window.addEventListener('resize', layout);
	layout();

	// ---------- Photo viewer ----------
	// A panel the size of the Work panel: photo on one side, caption and story on the other.
	// The photo flies from its spot in the carousel into place; the panel and text fade in around it.
	let current = null;
	let busy = false;

	// Keyframe that makes the big photo look like the small one: crop it to the small
	// photo's shape (centred), then scale and move it onto the small photo
	const asDisc = (big, small) => {
		const aspect = small.width / small.height;
		let cropW = big.width;
		let cropH = big.width / aspect;

		if (cropH > big.height) {
			cropH = big.height;
			cropW = big.height * aspect;
		}

		const insetX = (big.width - cropW) / 2;
		const insetY = (big.height - cropH) / 2;
		const scale = small.width / cropW;
		const dx = (small.left + small.width / 2) - (big.left + big.width / 2);
		const dy = (small.top + small.height / 2) - (big.top + big.height / 2);

		return {
			transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
			clipPath: `inset(${insetY}px ${insetX}px round ${12 / scale}px)`
		};
	};

	const asPanel = { transform: 'translate(0px, 0px) scale(1)', clipPath: 'inset(0px 0px round 8px)' };

	// Grow (or shrink) the photo to fill its side of the panel, keeping its shape
	const fitPhoto = img => {
		const box = img.parentElement;
		const cs = getComputedStyle(box);
		const w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const h = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
		const ratio = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : 4 / 3;
		const width = Math.min(w, h * ratio);

		img.style.width = width + 'px';
		img.style.height = (width / ratio) + 'px';
	};

	const openPhoto = async li => {
		if (busy || current) {
			return;
		}

		busy = true;

		const discEl = li.querySelector('.disc');
		const src = li.querySelector('img');
		const caption = li.querySelector('.disc-caption').textContent;
		const story = li.querySelector('.disc-story');

		const scrim = document.createElement('div');
		scrim.className = 'photo-scrim';

		const modal = document.createElement('figure');
		modal.className = 'photo-modal';
		modal.setAttribute('role', 'dialog');
		modal.setAttribute('aria-modal', 'true');
		modal.setAttribute('aria-label', caption);

		const bg = document.createElement('div');
		bg.className = 'photo-bg';

		const media = document.createElement('div');
		media.className = 'photo-media';
		const img = document.createElement('img');
		img.src = src.currentSrc || src.src;
		img.alt = caption;
		media.append(img);

		const text = document.createElement('figcaption');
		text.className = 'photo-text';
		const title = document.createElement('h3');
		title.textContent = caption;
		text.append(title);

		if (story) {
			text.append(...[...story.children].map(el => el.cloneNode(true)));
		}

		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'job-close';
		closeBtn.setAttribute('aria-label', 'Close');
		closeBtn.innerHTML = '&times;';

		modal.append(bg, media, text, closeBtn);

		// Make sure the photo has its real size before measuring where it lands
		if (img.decode) {
			await img.decode().catch(() => {});
		}

		document.body.append(scrim, modal);
		fitPhoto(img);
		document.documentElement.style.overflow = 'hidden';
		li.style.visibility = 'hidden';

		current = { li, modal, scrim, bg, img, fades: [text, closeBtn], returnFocus: discEl };

		closeBtn.addEventListener('click', closePhoto);
		scrim.addEventListener('click', closePhoto);

		if (!reduceMotion.matches && modal.animate) {
			const opts = { duration: OPEN_MS, easing: EASING };

			scrim.animate([{ opacity: 0 }, { opacity: 1 }], opts);
			bg.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], opts);
			current.fades.forEach(el => el.animate([{ opacity: 0, transform: 'translateY(1rem)' }, { opacity: 1, transform: 'none' }], { duration: OPEN_MS * 0.6, delay: OPEN_MS * 0.4, easing: EASING, fill: 'backwards' }));
			await img.animate([asDisc(img.getBoundingClientRect(), discEl.getBoundingClientRect()), asPanel], opts).finished;
		}

		closeBtn.focus({ preventScroll: true });
		busy = false;
	};

	const closePhoto = async () => {
		if (busy || !current) {
			return;
		}

		busy = true;

		const { li, modal, scrim, bg, img, fades, returnFocus } = current;

		if (!reduceMotion.matches && modal.animate) {
			const opts = { duration: OPEN_MS * 0.8, easing: EASING, fill: 'forwards' };

			fades.forEach(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: OPEN_MS * 0.25, fill: 'forwards' }));
			scrim.animate([{ opacity: 1 }, { opacity: 0 }], opts);
			bg.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94)' }], opts);
			await img.animate([asPanel, asDisc(img.getBoundingClientRect(), li.querySelector('.disc').getBoundingClientRect())], opts).finished;
		}

		modal.remove();
		scrim.remove();
		li.style.visibility = '';
		document.documentElement.style.overflow = '';
		current = null;
		busy = false;
		returnFocus.focus({ preventScroll: true });
	};

	document.addEventListener('keydown', e => {
		if (e.key === 'Escape') {
			closePhoto();
		}
	});

	window.addEventListener('resize', () => {
		if (current) {
			fitPhoto(current.img);
		}
	});
}
