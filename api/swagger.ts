// GET /swagger: Swagger UI (pinned CDN build) for /openapi.json on the same origin. Not graded.
const UI = 'https://unpkg.com/swagger-ui-dist@5.17.14';

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Watch API</title>
<link rel="stylesheet" href="${UI}/swagger-ui.css">
<style>body{margin:0}</style>
</head>
<body>
<div id="swagger-ui"></div>
<script src="${UI}/swagger-ui-bundle.js" crossorigin></script>
<script>
window.ui = SwaggerUIBundle({
  url: '/openapi.json',
  dom_id: '#swagger-ui',
  deepLinking: true,
  tryItOutEnabled: false,
  displayRequestDuration: true,
});
</script>
</body>
</html>`;

export default {
  fetch(): Response {
    return new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
};
