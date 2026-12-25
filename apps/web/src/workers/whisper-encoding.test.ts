import type { Tensor } from "@huggingface/transformers";
import { WhisperForConditionalGeneration } from "@huggingface/transformers";
import { describe, expect, it, vi } from "vitest";
import { encodeOnce, type WhisperEncoder } from "./whisper-encoding";

const sound = { name: "sound" } as unknown as Tensor, heard = { name: "heard" } as unknown as Tensor;

describe("encodeOnce", () => {
  it("listens to the sound and lets the model take the result over", async () => {
    const listen = vi.fn(async ({ model_inputs }: { model_inputs: Record<string, Tensor> }) => ({ ...model_inputs, encoder_outputs: heard }));
    const model: WhisperEncoder = { forward_params: ["input_features"], _prepare_encoder_decoder_kwargs_for_generation: listen };
    expect(await encodeOnce(model, sound)).toBe(heard);
    await encodeOnce(model, sound);
    expect(listen.mock.calls[0][0]).toMatchObject({ inputs_tensor: sound, model_inputs: { input_features: sound } });
    expect(model.forward_params).toEqual(["input_features", "encoder_outputs"]);
  });

  it("leaves the listening to a library that works differently", async () => {
    expect(await encodeOnce({} as WhisperEncoder, sound)).toBeUndefined();
  });

  it("knows the library in use", () => {
    expect((WhisperForConditionalGeneration.prototype as unknown as WhisperEncoder)._prepare_encoder_decoder_kwargs_for_generation).toBeTypeOf("function");
  });
});
