Component({
  properties: {
    icon: { type: String, value: "" },
    variant: { type: String, value: "" },
    title: { type: String, value: "暂无内容" },
    description: { type: String, value: "" },
    buttonText: { type: String, value: "" }
  },
  methods: {
    handleAction() {
      this.triggerEvent("action");
    }
  }
});
