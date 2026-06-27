const templates = {
  welcome: ({ name }) => ({
    subject: `Welcome, ${name}!`,
    body: `Hi ${name}, your account is ready and your first notification was created successfully.`
  }),
  order_shipped: ({ orderId, trackingCode }) => ({
    subject: `Your order ${orderId} has shipped`,
    body: `Good news! Order ${orderId} is on the way. Tracking code: ${trackingCode}.`
  }),
  password_reset: ({ name, resetCode }) => ({
    subject: `Password reset request for ${name}`,
    body: `Use the code ${resetCode} to reset the password for ${name}.`
  })
};

export function renderTemplate(templateName, variables = {}) {
  const template = templates[templateName];

  if (!template) {
    throw new Error(`Unknown template: ${templateName}`);
  }

  return template(variables);
}

export function listTemplates() {
  return Object.keys(templates);
}
