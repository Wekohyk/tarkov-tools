<script setup lang="ts">
import { currentDialog as dialog, answer } from './confirm'
import Modal from './Modal.vue'
import UiButton from './UiButton.vue'
</script>
<template>
  <Modal v-if="dialog" :title="dialog.title" :z-index="150" @close="answer(false)">
    <p class="text-copy whitespace-pre-wrap [overflow-wrap:anywhere]">{{ dialog.message }}</p>
    <div class="align-row justify-end mt-20px">
      <UiButton v-if="!dialog.alert" @click="answer(false)">{{ dialog.cancelText || '取消' }}</UiButton>
      <UiButton :variant="dialog.danger ? 'danger' : 'primary'" @click="answer(true)">{{
        dialog.confirmText || '确定'
      }}</UiButton>
    </div>
  </Modal>
</template>
