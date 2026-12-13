import type { UmlDocument } from "./schema.js";

/**
 * Creates the canonical multi-diagram Order Checkout System UML document
 * sharing a single Logic Backbone across a State Diagram and a Sequence Diagram.
 */
export function createOrderCheckoutSampleDocument(): UmlDocument {
  return {
    schemaVersion: "1.0",
    id: "doc-order-checkout",
    title: "Order Checkout System",
    description:
      "Multi-diagram UML bundle modeling order lifecycle states and checkout payment interactions over one shared Logic Backbone.",
    backbone: {
      entities: [
        {
          id: "customer",
          name: "Customer",
          kind: "actor",
          description: "End-user initiating checkout and payment.",
        },
        {
          id: "checkout-ui",
          name: "Checkout UI",
          kind: "component",
          stereotype: "web",
          description: "Browser checkout storefront component.",
        },
        {
          id: "order-service",
          name: "Order Service",
          kind: "service",
          stereotype: "microservice",
          description: "Authoritative owner of the order lifecycle.",
        },
        {
          id: "payment-gateway",
          name: "Payment Gateway",
          kind: "external",
          stereotype: "provider",
          description: "External PSP handling authorization and capture.",
        },
        {
          id: "inventory-service",
          name: "Inventory Service",
          kind: "service",
          stereotype: "microservice",
          description: "Tracks SKU stock holds and warehouse allocations.",
        },
      ],
      events: [
        {
          id: "submit-order",
          name: "Submit Order",
          payload: "{ cartId: string, items: LineItem[], totalCents: number }",
          description: "Customer confirms checkout cart.",
        },
        {
          id: "authorize-payment",
          name: "Authorize Payment",
          payload: "{ orderId: string, amountCents: number, token: string }",
          description: "Request authorization hold from Payment Gateway.",
        },
        {
          id: "payment-approved",
          name: "Payment Approved",
          payload: "{ orderId: string, transactionId: string }",
          description: "Payment Gateway approved authorization.",
        },
        {
          id: "payment-declined",
          name: "Payment Declined",
          payload: "{ orderId: string, reason: string }",
          description: "Payment Gateway rejected authorization.",
        },
        {
          id: "ship-order",
          name: "Ship Order",
          payload: "{ orderId: string, trackingNumber: string }",
          description: "Warehouse handed parcel to carrier.",
        },
      ],
      stateMachines: [
        {
          id: "order-lifecycle",
          name: "Order Lifecycle",
          ownerEntityId: "order-service",
          description: "Authoritative state machine for customer orders.",
          states: [
            {
              id: "state-initial",
              name: "Start",
              kind: "initial",
            },
            {
              id: "pending",
              name: "Pending",
              kind: "normal",
              entryAction: "createDraft()",
              doActivity: "validateCart()",
              exitAction: "lockTotal()",
              description: "Order draft created and awaiting submission.",
            },
            {
              id: "processing",
              name: "Processing",
              kind: "composite",
              description:
                "Composite fulfillment phase coordinating payment and stock reservation.",
            },
            {
              id: "payment-pending",
              name: "Payment Pending",
              kind: "normal",
              parentStateId: "processing",
              entryAction: "requestAuth()",
              doActivity: "awaitGateway()",
            },
            {
              id: "reserving-stock",
              name: "Reserving Stock",
              kind: "normal",
              parentStateId: "processing",
              entryAction: "holdInventory()",
            },
            {
              id: "payment-decision",
              name: "Payment Decision",
              kind: "choice",
              description: "Branch based on payment gateway outcome.",
            },
            {
              id: "confirmed",
              name: "Confirmed",
              kind: "normal",
              entryAction: "emitReceipt()",
            },
            {
              id: "failed",
              name: "Failed",
              kind: "normal",
              entryAction: "releaseHold()",
            },
            {
              id: "shipped",
              name: "Shipped",
              kind: "normal",
              entryAction: "notifyCarrier()",
            },
            {
              id: "state-final",
              name: "End",
              kind: "final",
            },
          ],
          transitions: [
            {
              id: "tr-init",
              sourceStateId: "state-initial",
              targetStateId: "pending",
            },
            {
              id: "tr-submit",
              sourceStateId: "pending",
              targetStateId: "processing",
              eventId: "submit-order",
              trigger: "submitOrder",
              guard: "items.length > 0",
              action: "openCheckout()",
            },
            {
              id: "tr-retry-payment",
              sourceStateId: "payment-pending",
              targetStateId: "payment-pending",
              trigger: "retryPayment",
              guard: "attempts < 3",
              action: "backoff()",
            },
            {
              id: "tr-reserve-stock",
              sourceStateId: "payment-pending",
              targetStateId: "reserving-stock",
              eventId: "authorize-payment",
              trigger: "authorizePayment",
            },
            {
              id: "tr-to-decision",
              sourceStateId: "processing",
              targetStateId: "payment-decision",
              trigger: "gatewayCallback",
            },
            {
              id: "tr-approved",
              sourceStateId: "payment-decision",
              targetStateId: "confirmed",
              eventId: "payment-approved",
              trigger: "paymentApproved",
              guard: "approved == true",
              action: "captureFunds()",
            },
            {
              id: "tr-declined",
              sourceStateId: "payment-decision",
              targetStateId: "failed",
              eventId: "payment-declined",
              trigger: "paymentDeclined",
              guard: "approved == false",
              action: "refundAuth()",
            },
            {
              id: "tr-ship",
              sourceStateId: "confirmed",
              targetStateId: "shipped",
              eventId: "ship-order",
              trigger: "shipOrder",
              action: "dispatchParcel()",
            },
            {
              id: "tr-done-shipped",
              sourceStateId: "shipped",
              targetStateId: "state-final",
            },
            {
              id: "tr-done-failed",
              sourceStateId: "failed",
              targetStateId: "state-final",
            },
          ],
        },
      ],
      interactions: [
        {
          id: "checkout-payment-flow",
          name: "Checkout & Payment Flow",
          description:
            "End-to-end synchronous and asynchronous checkout interaction with payment gateway.",
          participants: [
            { id: "p-customer", entityId: "customer", order: 0 },
            { id: "p-checkout-ui", entityId: "checkout-ui", order: 1 },
            { id: "p-order-service", entityId: "order-service", order: 2 },
            { id: "p-payment-gateway", entityId: "payment-gateway", order: 3 },
          ],
          messages: [
            {
              id: "msg-submit-order",
              order: 1,
              fromParticipantId: "p-customer",
              toParticipantId: "p-checkout-ui",
              kind: "sync",
              label: "Submit Order",
              eventId: "submit-order",
              triggersTransition: {
                stateMachineId: "order-lifecycle",
                transitionId: "tr-submit",
              },
            },
            {
              id: "msg-create-order",
              order: 2,
              fromParticipantId: "p-checkout-ui",
              toParticipantId: "p-order-service",
              kind: "sync",
              label: "createOrder(cart)",
              eventId: "submit-order",
            },
            {
              id: "msg-validate-totals",
              order: 3,
              fromParticipantId: "p-order-service",
              toParticipantId: "p-order-service",
              kind: "self",
              label: "validateTotals()",
            },
            {
              id: "msg-authorize-payment",
              order: 4,
              fromParticipantId: "p-order-service",
              toParticipantId: "p-payment-gateway",
              kind: "sync",
              label: "authorizePayment(amount)",
              eventId: "authorize-payment",
            },
            {
              id: "msg-payment-approved",
              order: 5,
              fromParticipantId: "p-payment-gateway",
              toParticipantId: "p-order-service",
              kind: "reply",
              label: "Payment Approved",
              eventId: "payment-approved",
              fragmentOperandId: "op-approved",
              triggersTransition: {
                stateMachineId: "order-lifecycle",
                transitionId: "tr-approved",
              },
            },
            {
              id: "msg-reserve-stock",
              order: 6,
              fromParticipantId: "p-order-service",
              toParticipantId: "p-checkout-ui",
              kind: "async",
              label: "reserveStockAndNotify()",
              fragmentOperandId: "op-opt-stock",
            },
            {
              id: "msg-payment-declined",
              order: 7,
              fromParticipantId: "p-payment-gateway",
              toParticipantId: "p-order-service",
              kind: "reply",
              label: "Payment Declined",
              eventId: "payment-declined",
              fragmentOperandId: "op-declined",
              triggersTransition: {
                stateMachineId: "order-lifecycle",
                transitionId: "tr-declined",
              },
            },
            {
              id: "msg-checkout-result",
              order: 8,
              fromParticipantId: "p-checkout-ui",
              toParticipantId: "p-customer",
              kind: "reply",
              label: "renderCheckoutStatus()",
            },
          ],
          fragments: [
            {
              id: "frag-payment-outcome",
              kind: "alt",
              label: "Payment Outcome",
              operands: [
                {
                  id: "op-approved",
                  guard: "payment approved",
                  messageIds: ["msg-payment-approved", "msg-reserve-stock"],
                },
                {
                  id: "op-declined",
                  guard: "payment declined",
                  messageIds: ["msg-payment-declined"],
                },
              ],
            },
            {
              id: "frag-reserve-stock",
              kind: "opt",
              label: "Stock Reservation",
              operands: [
                {
                  id: "op-opt-stock",
                  guard: "physical items",
                  messageIds: ["msg-reserve-stock"],
                },
              ],
            },
          ],
          stateInvariants: [
            {
              id: "inv-processing",
              participantId: "p-order-service",
              afterMessageOrder: 3,
              label: "Order == Processing",
              stateRef: {
                stateMachineId: "order-lifecycle",
                stateId: "processing",
              },
            },
            {
              id: "inv-confirmed",
              participantId: "p-order-service",
              afterMessageOrder: 6,
              label: "Order == Confirmed",
              stateRef: {
                stateMachineId: "order-lifecycle",
                stateId: "confirmed",
              },
            },
          ],
          notes: [
            {
              id: "note-idempotency",
              text: "Idempotency key guards payment retries",
              targetParticipantIds: ["p-order-service", "p-payment-gateway"],
              afterMessageOrder: 4,
            },
          ],
        },
      ],
    },
    views: [
      {
        id: "view-order-state",
        kind: "state",
        title: "Order Lifecycle",
        stateMachineId: "order-lifecycle",
        layout: {
          direction: "RIGHT",
          nodes: {
            "state-initial": { x: 24, y: 156, width: 20, height: 20 },
            pending: { x: 100, y: 112, width: 196, height: 106 },
            processing: { x: 380, y: 56, width: 472, height: 214 },
            "payment-pending": { x: 24, y: 56, width: 192, height: 86 },
            "reserving-stock": { x: 264, y: 66, width: 184, height: 66 },
            "payment-decision": { x: 928, y: 144, width: 44, height: 44 },
            confirmed: { x: 1068, y: 60, width: 184, height: 66 },
            failed: { x: 1068, y: 204, width: 184, height: 66 },
            shipped: { x: 1344, y: 60, width: 184, height: 66 },
            "state-final": { x: 1600, y: 148, width: 24, height: 24 },
          },
          edges: {
            "tr-retry-payment": {
              waypoints: [
                { x: 560, y: 112 },
                { x: 560, y: 74 },
                { x: 632, y: 74 },
                { x: 596, y: 142 },
              ],
              labelOffset: { x: 12, y: -14 },
            },
          },
        },
      },
      {
        id: "view-checkout-seq",
        kind: "sequence",
        title: "Checkout & Payment Flow",
        interactionId: "checkout-payment-flow",
        layout: {
          participantOrder: [
            "p-customer",
            "p-checkout-ui",
            "p-order-service",
            "p-payment-gateway",
          ],
          participantSpacing: 220,
          messageSpacing: 58,
        },
      },
    ],
  };
}

export const createOrderCheckoutSample = createOrderCheckoutSampleDocument;
