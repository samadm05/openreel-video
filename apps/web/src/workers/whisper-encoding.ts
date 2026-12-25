import type { Tensor } from "@huggingface/transformers";

/** The part of the speech model that listens to a piece of sound. The names are the library's own. */
export interface WhisperEncoder {
  forward_params: string[];
  _prepare_encoder_decoder_kwargs_for_generation(args: {
    inputs_tensor: Tensor;
    model_inputs: Record<string, Tensor>;
    model_input_name: string;
    generation_config: { guidance_scale: number | null };
  }): Promise<Record<string, Tensor>>;
}

/**
 * What the model heard in a piece of sound. That is most of the work, and finding the language, the words and, when those
 * fail, the phrases all start with it. The library does it anew each time unless it is handed over as `encoder_outputs`.
 */
export async function encodeOnce(model: WhisperEncoder, input_features: Tensor): Promise<Tensor | undefined> {
  // Another version of the library may not have this: then it listens each time, as it does by itself.
  if (typeof model._prepare_encoder_decoder_kwargs_for_generation !== "function" || !Array.isArray(model.forward_params)) return undefined;
  const { encoder_outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
    inputs_tensor: input_features, model_inputs: { input_features }, model_input_name: "input_features", generation_config: { guidance_scale: null },
  });
  // The library passes on only what is on this list, and leaves this one out for Whisper.
  if (encoder_outputs && !model.forward_params.includes("encoder_outputs")) model.forward_params = [...model.forward_params, "encoder_outputs"];
  return encoder_outputs;
}
