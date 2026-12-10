'use strict';

/////////
// Vendor
import * as THREE from 'https://unpkg.com/three@0.127.0/build/three.module.js';
import { GLTFLoader } from 'https://unpkg.com/three@0.127.0/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'https://unpkg.com/three@0.127.0/examples/jsm/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'https://unpkg.com/three@0.127.0/examples/jsm/loaders/DRACOLoader.js';
import { OrbitControls } from 'https://unpkg.com/three@0.127.0/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'https://unpkg.com/three@0.127.0/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'https://unpkg.com/three@0.127.0/examples/jsm/postprocessing/RenderPass.js';
import { GlitchPass } from 'https://unpkg.com/three@0.127.0/examples/jsm/postprocessing/GlitchPass.js';
import { BokehPass } from 'https://unpkg.com/three@0.127.0/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'https://unpkg.com/three@0.127.0/examples/jsm/postprocessing/UnrealBloomPass.js';

//////
// App
export default class Bg3d {
	//////////////
	// Constructor
	constructor (el, conf) {
		this.el = el;
		this.config = Object.assign({
			scene: 'assets/alcom-meshopt.glb',
			envMap: 'assets/envmap.jpg',

			fov: 50,
			easing: TWEEN.Easing.Quadratic.InOut,
			camTransDur: 2000,

			dev: false,

			postProcessing: {
				glitch: false,
				bokeh: false,
				bloom: false
			}
		}, conf);

		// Kick off
		this.init();
		this.load();
		this.loadEnv();
		this.lights();
		this.framerate();

		// Dev mode
		if (this.config.dev) {
			this.camera.position.z = 10;
			this.scene.add(new THREE.AxesHelper(500));
			this.controls = new OrbitControls(this.camera, this.renderer.domElement);

			document.documentElement.classList.add('dev');
		}
		// Not dev
		else {
			this.shadowFloor();
			this.postProcessing();
		}
	}

	///////////////////////
	// Copy camera position
	// Copies current camera position, used from console in dev mode and copied to different sections in index.html
	copyCameraPos () {
		const cameraPos = {
			x: this.camera.position.x,
			y: this.camera.position.y,
			z: this.camera.position.z,
			rx: this.camera.rotation.x,
			ry: this.camera.rotation.y,
			rz: this.camera.rotation.z,
			fov: this.camera.fov
		};

		if (this.postProcessing.bokehPass) {
			cameraPos.focus = this.postProcessing.bokehPass.materialBokeh.uniforms.focus.value;
			cameraPos.aperture = this.postProcessing.bokehPass.materialBokeh.uniforms.aperture.value;
		}

		console.log(JSON.stringify(cameraPos));
	}

	///////
	// Init
	init () {
		// Store object references here
		this.objects = {};

		// Create scene, renderer etc
		this.deltaTime = 0.016; // Assume 60fps on first frame 🤷
		this.clock = new THREE.Clock();
		this.scene = new THREE.Scene();
		this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: true}); // NOTE: alpha does not work well with our postProcessing, but keeping it true here for backwards compat
		this.camera = new THREE.PerspectiveCamera(this.config.fov, this.el.clientWidth / this.el.clientHeight, 0.01, 5000);
		this.focusX = 0;
		this.framePhoneView();

		// Enable shadows
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

		// Set render size
		this.renderer.setSize(this.el.clientWidth, this.el.clientHeight);
		// this.renderer.setPixelRatio(window.devicePixelRatio); // NOTE: Too performance heavy...
		this.el.appendChild(this.renderer.domElement);

		// Add composer
		this.composer = new EffectComposer(this.renderer);

		// Render pass
		this.composer.addPass(new RenderPass(this.scene, this.camera));

		// Update stuff on resize
		window.addEventListener('resize', e => {
			this.camera.aspect = this.el.clientWidth / this.el.clientHeight;
			this.camera.updateProjectionMatrix();
			this.renderer.setSize(this.el.clientWidth, this.el.clientHeight);
		});

		// Start the clock
		this.clock.start();
	}

	///////
	// Load
	// Load scene, enable shadows and store references to our objects
	load () {
		const loader = new GLTFLoader();
		loader.setMeshoptDecoder(MeshoptDecoder); // the model's geometry may be meshopt-compressed

		// Draco-compressed geometry (keeps every part's pivot where it was, unlike meshopt)
		const draco = new DRACOLoader();
		draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.4.1/');
		loader.setDRACOLoader(draco);

		loader.load(this.config.scene, glb => {
			// Modify all the scene objects
			glb.scene.traverse(node => {
				// Cast shadows on all meshes
				if (node.isMesh) {
					node.castShadow = true;
					node.receiveShadow = true;

					// And do this...? Anisotropic Filtering I guess?
					if (node.material.map) {
						node.material.map.anisotropy = 16;
					}

					Bg3d.dequantizePositions(node.geometry);
				}
				// Make lights cast shadows!
				else if (node.isLight) {
					node.castShadow = true;
					node.shadow.bias = -0.0002;
					// Phones: smaller shadow maps (much lighter on the GPU, barely visible difference on a small screen)
					const shadowSize = window.matchMedia('(max-width: 767px)').matches ? 1024 : 512 * 8;
					node.shadow.mapSize.width = shadowSize;
					node.shadow.mapSize.height = shadowSize;
					node.shadow.camera.near = 1;
					node.shadow.camera.far = 1000;

					if (this.config.dev) {
						this.scene.add(new THREE.SpotLightHelper(node));
					}
				}
			});

			// Add scene to the... scene
			this.scene.add(glb.scene);

			// Put parts that rotate back on their original pivots (compression moved them)
			this.restorePivots();

			// Grab objects (store them and their initial positions/rotations for later use)
			this.grabObjects();

			// Clickable objects can only be found once the model is in the scene
			this.findLinkTargets();

			// Hide dev floor
			if (!this.config.dev) {
				const devFloor = this.scene.getObjectByName('dev_floor');

				if (devFloor) {
					devFloor.visible = false;
				}
			}
		});
	}

	////////////////////////
	// Load evnvironment map
	loadEnv () {
		const loader = new THREE.TextureLoader();

		loader.load(this.config.envMap, texture => {
			const renderTarget = new THREE.WebGLCubeRenderTarget(texture.image.height);

			renderTarget.fromEquirectangularTexture(this.renderer, texture);

			this.scene.environment = renderTarget.texture;
		});
	}

	/////////
	// Lights
	// NOTE: Lights are included in the GLTF scene so we only add an amblight
	lights () {
		this.ambLight = new THREE.AmbientLight(0xffffff, 2);
		this.otherlight = new THREE.AmbientLight(0xffffff, 2);
		this.moreLight = new THREE.AmbientLight(0xffffff, 2);		
		this.scene.add(this.ambLight);
		// this.scene.add(this.otherlight);
		// this.scene.add(this.moreLight);
	}

	///////////////
	// Shadow floor
	// Create a transparent shadow catcher
	// https://threejs.org/docs/#api/en/materials/ShadowMaterial
	shadowFloor () {
		const geometry = new THREE.PlaneGeometry(2000, 2000);
		geometry.rotateX(-Math.PI / 2);

		const material = new THREE.ShadowMaterial();
		material.opacity = 0.2;

		this.floor = new THREE.Mesh(geometry, material);
		this.floor.receiveShadow = true;
		this.scene.add(this.floor);
	}

	//////////////////
	// Post processing
	postProcessing () {
		// Bloom
		if (this.config.postProcessing.bloom) {
			this.postProcessing.bloomPass = new UnrealBloomPass({
				x: this.el.clientWidth,
				y: this.el.clientHeight
			}, 1.5, 0.5, 0.85);

			this.composer.addPass(this.postProcessing.bloomPass);
		}
		// Bokeh
		if (this.config.postProcessing.bokeh) {
			this.postProcessing.bokehPass = new BokehPass(this.scene, this.camera, {
				width: this.el.clientWidth,
				height: this.el.clientWidth,
				focus: 1.0,
				aperture: 0.015,
				maxblur: 1.0
			});

			this.composer.addPass(this.postProcessing.bokehPass);
		}
		// Glitch
		if (this.config.postProcessing.glitch) {
			this.postProcessing.glitchPass = new GlitchPass();

			this.composer.addPass(this.postProcessing.glitchPass);
		}
	}

	// Narrow screens: the camera shots are framed for a wide screen with the objects on the
	// right, so a plain centred crop cuts them off. As the screen narrows, pan the view towards
	// the section's objects (its "fx": their centre, in -1..1 across a 16:10 frame) and pull
	// back a little so more of them fit. Wide screens are left exactly as they are.
	framePhoneView () {
		const camera = this.camera;
		const update = camera.updateProjectionMatrix.bind(camera);
		const REF = 1.6;
		const NARROWEST = 0.5;
		const PAN = 0.5; // how far towards the objects to pan on the narrowest screens (1 = all the way)

		camera.updateProjectionMatrix = () => {
			update();

			const aspect = camera.aspect;

			if (aspect >= REF) {
				return;
			}

			const t = Math.min(1, (REF - aspect) / (REF - NARROWEST));
			const zoomOut = 1 + 0.3 * t;
			const halfWidth = zoomOut * aspect / REF; // visible half-width, in 16:10 frame units
			const f = 1 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
			const m = camera.projectionMatrix.elements;

			m[0] = f / (zoomOut * aspect);
			m[5] = f / zoomOut;
			m[8] = (this.focusX || 0) * t * PAN / halfWidth;
			camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
		};
	}

	setCameraPos (newPos) {
		this.currentCameraPos = Object.assign({fov: this.config.fov}, newPos);

		if (newPos.fx !== undefined && newPos.fx !== this.focusX) {
			this.focusX = newPos.fx;
			this.camera.updateProjectionMatrix();
		}

		// Position
		this.camera.position.x = newPos.x;
		this.camera.position.y = newPos.y;
		this.camera.position.z = newPos.z;

		// Rotation
		this.camera.rotation.x = newPos.rx;
		this.camera.rotation.y = newPos.ry;
		this.camera.rotation.z = newPos.rz;

		// Focus
		if (newPos.focus && this.postProcessing.bokehPass) {
			// On object
			if (typeof this.objects[newPos.focus] !== 'undefined') {
				this.postProcessing.bokehPass.materialBokeh.uniforms.focus.value = this.camera.position.distanceTo(this.objects[newPos.focus].position)
			}
			// At a distance
			else if (!isNaN(newPos.focus)) {
				this.postProcessing.bokehPass.materialBokeh.uniforms.focus.value = newPos.focus;
			}
			// TODO: Yea because the objects hasn't been loaded yet ????
			else {
				console.error('Focus arg is netither an available object nor a number, fail on you!');
				console.dir(newPos.focus);
			}
		}

		// Aperture
		if (newPos.aperture && this.postProcessing.bokehPass) {
			this.postProcessing.bokehPass.materialBokeh.uniforms.aperture.value = newPos.aperture;
		}

		// FOV
		if (newPos.fov) {
			this.camera.fov = newPos.fov;

			// Need this for FOV change to take effect
			this.camera.updateProjectionMatrix();
		}
	}

	tweenCameraPos (newPos) {
		const oldPos = {
			x: this.camera.position.x,
			y: this.camera.position.y,
			z: this.camera.position.z,
			rx: this.camera.rotation.x,
			ry: this.camera.rotation.y,
			rz: this.camera.rotation.z,
			fov: this.camera.fov,
			fx: this.focusX || 0,
			focus: 1.0,
			aperture: 0.025
		};

		if (this.postProcessing.bokehPass) {
			oldPos.focus = this.postProcessing.bokehPass.materialBokeh.uniforms.focus.value;
			oldPos.aperture = this.postProcessing.bokehPass.materialBokeh.uniforms.aperture.value;
		}

		new TWEEN.Tween(oldPos).to(newPos, this.config.camTransDur).easing(this.config.easing).start().onUpdate(() => {
			this.setCameraPos(oldPos);
		});
	}

	 // TODO: Animate
	tweenBg (newColor) {
		this.setBg(newColor);
	}

	setBg (newColor) {
		this.scene.background = new THREE.Color(newColor);
	}

	///////////////////////////
	// Keep track of framerate
	framerate () {
		this.fpsEl = document.querySelector('[data-fps]');
		this.fps = 0;
		this.stableFps = 0;
		this.fpsRounding = 0.75;
		this.fpsDips = 0; // Number of dips
		this.fpsThreshold = 30; // Minimum FPS
		this.fpsDipsThreshold = 120; // Number of times FPS is allowed to dip below threshold
		this.trackFps = true;
		this.hasInformedFps = false;
	}

	trackFramerate () {
		this.fps = 1 / this.deltaTime;
		this.stableFps = this.fpsRounding * this.stableFps + (1 - this.fpsRounding) * this.fps;

		// Show FPS in dev mode
		if (this.config.dev) {
			this.fpsEl.textContent = Math.round(this.stableFps);
		}

		// Increase dips
		if (this.fps < this.fpsThreshold) {
			this.fpsDips++;
		}

		// If too many dips
		if (this.fpsDips > this.fpsDipsThreshold) {
			// Stop tracking
			if (!this.config.dev) {
				this.trackFps = false;
			}

			// Inform window
			if (!this.hasInformedFps) {
				document.body.dispatchEvent(new Event('bg3d/fps-dip'));

				this.hasInformedFps = true;
			}
		}
	}

	///////////////
	// Grab Objects
	// Save references to our objects and their original positions
	grabObjects () {
		const objects = [
			'flower_enemy', 'block_brick', 'block_brick_2', 'block_question', 'mushroom',
			'laptop_screen', 'espresso_crema', 'globe_holder', 'compass_arrow',
			'clock_hour_hand', 'clock_minute_hand', 'clock_bell_hammer', 'clock_bell_left', 'clock_bell_right',
			'skateboard', 'skateboard_wheel_back_left', 'skateboard_wheel_front_left', 'skateboard_wheel_back_right', 'skateboard_wheel_front_right',
			'r2d2_controller', 'r2d2_head', 'camera_lens',
			'mclaren', 'globe', 'compass', 'warp_pipe',
			'model_0', 'wing_left', 'wing_right'
		];

		objects.forEach(objName => {
			// Blender exports duplicates as "name.001", which three.js sanitizes to "name001"
			const obj = this.scene.getObjectByName(objName) || this.scene.getObjectByName(objName + '001');

			if (obj) {
				obj.userData.origPos = {
					x: obj.position.x,
					y: obj.position.y,
					z: obj.position.z
				};
				obj.userData.origRot = {
					x: obj.rotation.x,
					y: obj.rotation.y,
					z: obj.rotation.z
				};

				this.objects[objName] = obj;
			}
		});
	}

	////////
	// Links
	// 3D objects that open a page when clicked. `name` is the object's name in the model.
	// A url starting with # scrolls to that section of the page instead of opening a tab.
	static LINKS = [
		{ name: 'mclaren', url: 'https://en.wikipedia.org/wiki/McLaren_MP4/6' },
		{ name: 'camera', url: 'https://www.ebay.com/shop/canon-powershot-sx240?_nkw=canon+powershot+sx240' },
		{ name: 'laptop', url: 'https://support.apple.com/en-us/111869' },
		{ name: 'espresso_plate', url: 'https://en.wikipedia.org/wiki/Flat_white' }, // cup, crema, saucer and spoon
		{ name: 'compass', url: 'https://www.google.com/maps/place/Nova+Scotia,+Canada/data=!4m2!3m1!1s0x4b591298de18cf45:0x102581ef8cf0940?sa=X&ved=1t:242&ictx=111' },
		{ name: ['block_brick', 'block_brick_2', 'block_question'], url: 'https://tetr.io/' }, // the ? block includes its mushroom
		{ name: 'warp_pipe', url: 'https://en.wikipedia.org/wiki/Nintendo_3DS' }, // includes the piranha plant
		{ name: 'globe_stand', url: 'https://www.geoguessr.com/' }, // the whole globe; bet you can't find me
		{ name: 'clock', url: 'https://time.is/New_York' }, // it's later than you think
		{ name: 'Plane001', url: '#photos' }, // the photo frame: there's more where that came from
		{ name: 'model_0', url: 'mailto:alice.zhao@uwaterloo.ca?subject=I%20love%20you%20%3C3' } // the flying letter (wings included)
	];

	// The compressed model stores positions as integers that the GPU scales back up.
	// three r127's click testing (raycasting) and bounds read those integers as-is,
	// which puts every object in the wrong place, so turn positions back into floats.
	static dequantizePositions (geometry) {
		const pos = geometry.attributes.position;

		if (!pos || !pos.normalized) {
			return;
		}

		const type = pos.isInterleavedBufferAttribute ? pos.data.array.constructor : pos.array.constructor;
		const scale = { Int8Array: 127, Uint8Array: 255, Int16Array: 32767, Uint16Array: 65535 }[type.name];

		if (!scale) {
			return;
		}

		const out = new Float32Array(pos.count * 3);

		for (let i = 0; i < pos.count; i++) {
			out[i * 3] = Math.max(pos.getX(i) / scale, -1);
			out[i * 3 + 1] = Math.max(pos.getY(i) / scale, -1);
			out[i * 3 + 2] = Math.max(pos.getZ(i) / scale, -1);
		}

		geometry.setAttribute('position', new THREE.BufferAttribute(out, 3));
		geometry.computeBoundingBox();
		geometry.computeBoundingSphere();
	}

	// Compressing the model (meshopt quantization) moves some parts' origins to the middle of
	// their shape, so anything rotating around its origin swings around the wrong point.
	// For these parts, put the origin back where it was in the original model and shift the
	// shape the opposite way, so they look identical but pivot correctly.
	static PIVOTS = {
		clock_hour_hand001: [0, 0, 0.004084728192538023],
		clock_minute_hand001: [0, 0, 0.002993797417730093],
		laptop_screen001: [0, 0.008076086640357971, -0.2053459882736206] // the hinge
	};

	restorePivots () {
		Object.entries(Bg3d.PIVOTS).forEach(([name, position]) => {
			const obj = this.scene.getObjectByName(name);

			if (!obj) {
				return;
			}

			obj.updateMatrix();
			const was = obj.matrix.clone();

			obj.position.fromArray(position);
			obj.scale.set(1, 1, 1);
			obj.updateMatrix();

			// Shape offset = new origin's inverse * old transform (identity for the uncompressed model)
			const fix = obj.matrix.clone().invert().multiply(was);

			if (obj.isMesh) {
				obj.geometry.applyMatrix4(fix);
			}
			else {
				obj.children.forEach(child => child.applyMatrix4(fix));
			}
		});
	}

	// Called after the model loads: find each linked object by name
	findLinkTargets () {
		this.linkTargets = new Map();

		// `name` can be one object or a list of objects that share a link
		Bg3d.LINKS.forEach(link => [].concat(link.name).forEach(name => {
			// Skip three.js cameras/lights that share a name. Blender duplicates come through
			// as "name001", but only fall back to that when there's no exact match: the McLaren
			// has a part called "model_0001", which used to steal the letter's link.
			const find = wanted => {
				let found = null;
				this.scene.traverse(o => {
					if (!found && o.name === wanted && !o.isCamera && !o.isLight) {
						found = o;
					}
				});
				return found;
			};
			const obj = find(name) || find(name + '001');

			if (obj) {
				this.linkTargets.set(obj, link.url);
			}
			else {
				console.warn('[bg3d] clickable object not found:', name);
			}
		}));
	}

	// Returns the link URL of the object under a screen point, or null.
	// Only the closest thing under the pointer counts, so objects behind others aren't clickable.
	linkAt (clientX, clientY) {
		// Nothing to click until the model has loaded
		if (!this.linkTargets || !this.linkTargets.size || !this.camera) {
			return null;
		}

		const rect = this.el.getBoundingClientRect();
		const pointer = new THREE.Vector2(
			((clientX - rect.left) / rect.width) * 2 - 1,
			-((clientY - rect.top) / rect.height) * 2 + 1
		);

		this.raycaster = this.raycaster || new THREE.Raycaster();
		this.raycaster.setFromCamera(pointer, this.camera);

		const hit = this.raycaster.intersectObject(this.scene, true).find(h => h.object.isMesh && h.object.visible);

		for (let o = hit && hit.object; o; o = o.parent) {
			if (this.linkTargets.has(o)) {
				return this.linkTargets.get(o);
			}
		}

		return null;
	}

	//////////
	// Animate
	animate () {
		const elapsedTime = this.clock.getElapsedTime();

		if (this.controls && this.controls.update) {
			this.controls.update();
		}

		// About
		if (this.objects.skateboard) {
			this.objects.skateboard.rotation.x = this.objects.skateboard.userData.origRot.x + (Math.sin(elapsedTime * 2) / 16);
		}

		if (this.objects.skateboard_wheel_front_left) {
			this.objects.skateboard_wheel_front_left.rotation.z = -(elapsedTime / 2);
		}

		if (this.objects.skateboard_wheel_front_right) {
			this.objects.skateboard_wheel_front_right.rotation.z = -(elapsedTime / 3);
		}

		if (this.objects.skateboard_wheel_back_right) {
			this.objects.skateboard_wheel_back_right.rotation.z = -elapsedTime;
		}

		if (this.objects.skateboard_wheel_back_left) {
			this.objects.skateboard_wheel_back_left.rotation.z = -(elapsedTime * 20);
		}

		if (this.objects.r2d2_controller) {
			this.objects.r2d2_controller.rotation.y = -(elapsedTime / 3);
		}

		if (this.objects.r2d2_head) {
			this.objects.r2d2_head.rotation.y = this.objects.r2d2_head.userData.origRot.y + (Math.sin(elapsedTime));
		}

		if (this.objects.camera_lens) {
			this.objects.camera_lens.rotation.z = this.objects.camera_lens.userData.origRot.z + (Math.sin(elapsedTime) / 2);
			this.objects.camera_lens.position.z = this.objects.camera_lens.userData.origPos.z + (Math.sin(elapsedTime) / 16);
		}

		// F1 car: engine rumble, plus a slow lean like it's taking a corner
		if (this.objects.mclaren) {
			const car = this.objects.mclaren;
			const rumble = Math.sin(elapsedTime * 60) * 0.0006 + Math.sin(elapsedTime * 37) * 0.0004;
			car.position.y = car.userData.origPos.y + rumble;
			car.rotation.y = car.userData.origRot.y + Math.sin(elapsedTime * 0.6) * 0.12;
			car.rotation.z = car.userData.origRot.z + Math.sin(elapsedTime * 0.6) * 0.02;
		}

		// Play (Mario)
		// Blocks hop one after another, like they've just been bumped from below
		const hop = (t) => Math.max(0, Math.sin(t)) ** 3 * 0.025;

		if (this.objects.block_brick) {
			this.objects.block_brick.position.y = this.objects.block_brick.userData.origPos.y + hop(elapsedTime * 2.5);
		}

		if (this.objects.block_question) {
			this.objects.block_question.position.y = this.objects.block_question.userData.origPos.y + hop(elapsedTime * 2.5 - 0.8);
			this.objects.block_question.rotation.y = this.objects.block_question.userData.origRot.y + Math.sin(elapsedTime * 2.5 - 0.8) * 0.06;
		}

		if (this.objects.block_brick_2) {
			this.objects.block_brick_2.position.y = this.objects.block_brick_2.userData.origPos.y + hop(elapsedTime * 2.5 - 1.6);
		}

		// Piranha plant rises out of the pipe and sinks back, turning as it goes
		if (this.objects.flower_enemy) {
			const rise = (Math.sin(elapsedTime * 0.9) + 1) / 2; // 0..1
			this.objects.flower_enemy.position.y = this.objects.flower_enemy.userData.origPos.y - 0.06 + rise * 0.06;
			this.objects.flower_enemy.rotation.y = this.objects.flower_enemy.userData.origRot.y + Math.sin(elapsedTime * 1.8) * 0.6;
		}

		// Mushroom floats above the question block and spins slowly
		if (this.objects.mushroom) {
			this.objects.mushroom.position.y = this.objects.mushroom.userData.origPos.y + Math.sin(elapsedTime * 1.5) * 0.02;
			this.objects.mushroom.rotation.y = elapsedTime * 1.2;
		}

		// Work
		if (this.objects.laptop_screen) {
			this.objects.laptop_screen.rotation.x = this.objects.laptop_screen.userData.origRot.x + (Math.sin(elapsedTime / 1) / 5);
		}

		if (this.objects.espresso_crema) {
			this.objects.espresso_crema.rotation.y = -(elapsedTime / 4);
		}

		if (this.objects.lamp_head) {
			this.objects.lamp_head.rotation.y = this.objects.lamp_head.userData.origRot.y + (Math.sin(elapsedTime / 2.5) / 4);
		}

		// Contact
		if (this.objects.globe_holder) {
			this.objects.globe_holder.rotation.y = elapsedTime / 2;
		}

		if (this.objects.compass_arrow) {
			// Swings, overshoots and settles every 6 seconds, then twitches
			const t = elapsedTime % 6;
			const settle = Math.exp(-t * 0.9) * Math.cos(t * 5) * 1.2;
			const twitch = Math.sin(elapsedTime * 13) * 0.015;
			this.objects.compass_arrow.rotation.y = this.objects.compass_arrow.userData.origRot.y + settle + twitch;
		}

		// End: the letter flaps its wings and bobs up on each downstroke
		if (this.objects.wing_left && this.objects.wing_right) {
			const flap = Math.sin(elapsedTime * 7) * 0.55 + 0.15;
			this.objects.wing_left.rotation.z = this.objects.wing_left.userData.origRot.z - flap;
			this.objects.wing_right.rotation.z = this.objects.wing_right.userData.origRot.z + flap;
		}

		if (this.objects.model_0) {
			this.objects.model_0.position.y = this.objects.model_0.userData.origPos.y + Math.sin(elapsedTime * 7 - 1) * 0.004;
		}

		if (this.objects.clock_bell_hammer) {
			this.objects.clock_bell_hammer.rotation.z = this.objects.clock_bell_hammer.userData.origRot.z + (Math.sin(elapsedTime * 35) / 2);
		}

		if (this.objects.clock_bell_left && this.objects.clock_bell_right) {
			this.objects.clock_bell_left.rotation.z = this.objects.clock_bell_left.userData.origRot.z + (Math.sin(elapsedTime * 50) / 50);
			this.objects.clock_bell_right.rotation.z = this.objects.clock_bell_right.userData.origRot.z + (Math.sin(elapsedTime * 50) / 50);
		}

		if (this.objects.clock_minute_hand) {
			this.objects.clock_minute_hand.rotation.z = -(elapsedTime);
		}

		if (this.objects.clock_hour_hand) {
			this.objects.clock_hour_hand.rotation.z = -(elapsedTime / 12);
		}

		TWEEN.update();
	}

	/////////
	// Render
	render () {
		this.deltaTime = this.clock.getDelta();

		this.animate();
		this.composer.render();

		if (this.trackFps) {
			this.trackFramerate();
		}
	}
}
