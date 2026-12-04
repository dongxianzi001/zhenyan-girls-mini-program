Component({
  properties: {
    title: { type: String, value: "" },
    actionText: { type: String, value: "" }
  },
  methods: {
    onTapAction() { this.triggerEvent("action"); }
  }
});
