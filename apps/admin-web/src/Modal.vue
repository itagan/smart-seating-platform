<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
defineProps<{ title: string }>();
const emit = defineEmits(["close"]);
const box = ref<HTMLElement>();
let previous: HTMLElement | null = null;
function key(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    emit("close");
  }
  if (e.key === "Tab" && box.value) {
    const nodes = Array.from(
      box.value.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea,[tabindex="0"]',
      ),
    );
    const first = nodes[0],
      last = nodes.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }
}
onMounted(() => {
  previous = document.activeElement as HTMLElement;
  box.value?.querySelector<HTMLElement>("button")?.focus();
  document.addEventListener("keydown", key);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", key);
  previous?.focus();
});
</script>
<template>
  <div class="scrim">
    <section
      ref="box"
      class="dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
    >
      <header>
        <h2>{{ title }}</h2>
        <button class="iconbtn" aria-label="关闭弹窗" @click="emit('close')">
          关闭
        </button>
      </header>
      <slot />
    </section>
  </div>
</template>
