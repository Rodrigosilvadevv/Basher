-- Permite enviar áudio no chat: o bucket "chat" só aceitava imagem.
-- (Config de storage; já aplicada no projeto.) NÃO aplicar sem revisão.

update storage.buckets
set allowed_mime_types = array[
  'image/jpeg','image/png','image/webp',
  'audio/webm','audio/mp4','audio/aac','audio/mpeg','audio/ogg','audio/x-m4a','audio/3gpp'
]
where id = 'chat';
