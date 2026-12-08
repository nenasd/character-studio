// Owns only the installed model, its scene membership and release order.
// UI helpers/selection are detached by the application before clear().
export class ModelScene {
  #controller=null;
  constructor({scene,disposeRoot}) { this.scene=scene;this.disposeRoot=disposeRoot; }
  get controller() { return this.#controller; }
  install(controller) {
    if(this.#controller)throw Error('현재 모델을 해제한 뒤 새 모델을 설치하세요.');
    this.scene.add(controller.root);
    this.#controller=controller;
    return controller;
  }
  clear() {
    const controller=this.#controller;
    if(!controller)return;
    this.#controller=null;
    try { controller.dispose(); }
    finally {
      this.scene.remove(controller.root);
      this.disposeRoot(controller.root);
    }
  }
}
