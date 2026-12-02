// Work cards: click a card and it flips over while growing into a large panel
// that covers most of the screen. The × button, Esc, or clicking outside reverses it.
//
// No layout changes during the animation: the front is a copy of the card at the
// card's exact size, the back is laid out once at its final size, and only
// transforms (move, scale, rotate) are animated. So text never re-wraps mid-flip.
const DURATION = 1000;
const CLOSE_DURATION = 700;
const EASING = 'cubic-bezier(0.16, 1, 0.3, 1)'; // the site's --easing: quick start, long soft landing
const PERSPECTIVE = 'perspective(2000px)';

export default function workCards (container) {
	if (!container) {
		return;
	}

	const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	let current = null; // { card, modal, scrim, front, back, returnFocus }
	let busy = false;

	// The panel's final size and position: most of the screen, centred
	const panelRect = () => {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const small = vw < 800;
		const width = Math.min(vw - (small ? 24 : vw * 0.1), 1200);
		const height = vh - (small ? 24 : vh * 0.12);

		return { left: (vw - width) / 2, top: (vh - height) / 2, width, height };
	};

	const place = (el, r) => Object.assign(el.style, {
		left: r.left + 'px',
		top: r.top + 'px',
		width: r.width + 'px',
		height: r.height + 'px'
	});

	// Transform that makes an element laid out at `own` appear at `at`
	const toward = (own, at, deg) => {
		const dx = (at.left + at.width / 2) - (own.left + own.width / 2);
		const dy = (at.top + at.height / 2) - (own.top + own.height / 2);

		// Order matters (read right to left): scale to on-screen size, rotate, apply perspective
		// centred on the card itself, then move it. Otherwise off-centre cards skew badly.
		return `translate(${dx}px, ${dy}px) ${PERSPECTIVE} rotateY(${deg}deg) scale(${at.width / own.width}, ${at.height / own.height})`;
	};

	// Plays the flip forwards (open) or backwards (close).
	// One continuous motion with the site's easing: both faces move, grow and turn together
	// (front 0 -> 180deg, back -180 -> 0deg); backface-visibility hides whichever is facing away,
	// so the swap happens exactly at the halfway point without any change of speed.
	// Closing plays the keyframes backwards but keeps the easing forwards (and is a bit
	// shorter), so it also starts quickly instead of creeping out of the open state.
	const animateFlip = ({ scrim, front, back }, cardRect, panel, reverse) => {
		const opts = { duration: reverse ? CLOSE_DURATION : DURATION, easing: EASING, fill: 'both' };
		const order = frames => (reverse ? frames.reverse() : frames);

		const a = front.animate(order([
			{ transform: toward(cardRect, cardRect, 0) },
			{ transform: toward(cardRect, panel, 180) }
		]), opts);

		const b = back.animate(order([
			{ transform: toward(panel, cardRect, -180) },
			{ transform: toward(panel, panel, 0) }
		]), opts);

		scrim.animate(order([{ opacity: 0 }, { opacity: 1 }]), opts);

		return Promise.all([a.finished, b.finished]);
	};

	const open = async card => {
		if (busy || current) {
			return;
		}

		busy = true;

		const cardRect = card.getBoundingClientRect();
		const panel = panelRect();

		const scrim = document.createElement('div');
		scrim.className = 'job-scrim';

		const modal = document.createElement('div');
		modal.className = 'job-modal';
		modal.setAttribute('role', 'dialog');
		modal.setAttribute('aria-modal', 'true');
		modal.setAttribute('aria-label', card.querySelector('h3').textContent.trim());

		const front = card.querySelector('.job-front').cloneNode(true);
		const back = card.querySelector('.job-back').cloneNode(true);

		front.setAttribute('aria-hidden', 'true');
		place(front, cardRect);
		place(back, panel);
		modal.append(front, back);

		// Attached to <body> so no section transform can trap the fixed panel
		document.body.append(scrim, modal);
		card.classList.add('is-away');
		document.documentElement.style.overflow = 'hidden';

		current = { card, modal, scrim, front, back, returnFocus: document.activeElement };

		back.addEventListener('click', e => {
			if (e.target.closest('.job-close')) {
				close();
			}
		});
		scrim.addEventListener('click', close);

		if (!reduceMotion.matches && back.animate) {
			await animateFlip(current, cardRect, panel, false);
		}

		front.style.visibility = 'hidden';
		back.querySelector('.job-close').focus({ preventScroll: true });
		busy = false;
	};

	const close = async () => {
		if (busy || !current) {
			return;
		}

		busy = true;

		const { card, modal, scrim, front, back, returnFocus } = current;
		const cardRect = card.getBoundingClientRect();
		const panel = back.getBoundingClientRect();

		// Card size could differ if the window was resized while open
		place(front, cardRect);
		front.style.visibility = '';
		back.getAnimations().forEach(a => a.cancel());
		front.getAnimations().forEach(a => a.cancel());

		if (!reduceMotion.matches && back.animate) {
			await animateFlip(current, cardRect, panel, true);
		}

		modal.remove();
		scrim.remove();
		card.classList.remove('is-away');
		document.documentElement.style.overflow = '';
		current = null;
		busy = false;

		(returnFocus && returnFocus.isConnected && returnFocus !== document.body ? returnFocus : card).focus({ preventScroll: true });
	};

	container.querySelectorAll('.job').forEach(card => {
		card.addEventListener('click', e => {
			// Let links on the card work normally
			if (!e.target.closest('a')) {
				open(card);
			}
		});

		// Cards are focusable (tabindex), so Enter / Space opens them too
		card.addEventListener('keydown', e => {
			if ((e.key === 'Enter' || e.key === ' ') && e.target === card) {
				e.preventDefault();
				open(card);
			}
		});
	});

	document.addEventListener('keydown', e => {
		if (e.key === 'Escape') {
			close();
		}
	});

	// Keep the panel fitted to the screen if the window changes size
	window.addEventListener('resize', () => {
		if (current && !busy) {
			place(current.back, panelRect());
		}
	});
}
