
import mongoose from "mongoose";

import {
  commitReservedSizeStock,
  releaseReservedSizeStock,
} from "../products/product.repository.js";
import { deleteCachePattern } from "../products/product.cache.js";

import {
  findReservationByOrderId,
  transitionReservation,
} from "./reservation.repository.js";

import { InventoryReservationError } from "./reservation.service.js";

const VALID_ACTIONS = ["COMMIT", "RELEASE", "EXPIRE"];

const releaseItems = async (items, session) => {
  for (const item of items) {
    const product = await releaseReservedSizeStock(
      item.product,
      item.size,
      item.quantity,
      session
    );

    if (!product) {
      throw new InventoryReservationError(
        `Could not release inventory for product ${item.product}, size ${item.size}`,
        "INVENTORY_RELEASE_FAILED"
      );
    }
  }
};

const commitItems = async (items, session) => {
  for (const item of items) {
    const product = await commitReservedSizeStock(
      item.product,
      item.size,
      item.quantity,
      session
    );

    if (!product) {
      throw new InventoryReservationError(
        `Could not commit inventory for product ${item.product}, size ${item.size}`,
        "INVENTORY_COMMIT_FAILED"
      );
    }
  }
};

/**
 * Finalizes a reservation using the caller's MongoDB session.
 *
 * IMPORTANT:
 * The caller must already be running a transaction on this session.
 * This function does not start, commit, or end the transaction.
 */
export const finalizeReservationInSession = async ({
  orderId,
  action,
  session,
}) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new InventoryReservationError(
      "Invalid order ID",
      "INVALID_ORDER_ID"
    );
  }

  if (!VALID_ACTIONS.includes(action)) {
    throw new InventoryReservationError(
      "Action must be COMMIT, RELEASE, or EXPIRE",
      "INVALID_ACTION"
    );
  }

  if (!session || !session.inTransaction()) {
    throw new InventoryReservationError(
      "An active MongoDB transaction is required",
      "TRANSACTION_REQUIRED"
    );
  }

  const reservation = await findReservationByOrderId(
    orderId,
    session
  );

  if (!reservation) {
    throw new InventoryReservationError(
      "Reservation not found",
      "RESERVATION_NOT_FOUND"
    );
  }

  // Idempotent terminal-state handling.
  if (
    action === "COMMIT" &&
    reservation.status === "COMMITTED"
  ) {
    return {
      status: "COMMITTED",
      alreadyFinalized: true,
    };
  }

  if (
    action === "RELEASE" &&
    ["RELEASED", "EXPIRED"].includes(reservation.status)
  ) {
    return {
      status: reservation.status,
      alreadyFinalized: true,
    };
  }

  if (
    action === "EXPIRE" &&
    ["EXPIRED", "RELEASED", "COMMITTED"].includes(
      reservation.status
    )
  ) {
    return {
      status: reservation.status,
      alreadyFinalized: true,
    };
  }

  if (reservation.status !== "RESERVED") {
    throw new InventoryReservationError(
      `Cannot ${action.toLowerCase()} a ${reservation.status} reservation`,
      "INVALID_RESERVATION_TRANSITION"
    );
  }

  const isExpired = reservation.expiresAt <= new Date();

  if (action === "EXPIRE" && !isExpired) {
    return {
      status: "RESERVED",
      alreadyFinalized: false,
      notExpired: true,
    };
  }

  // A late commit must release the held stock instead.
  if (action === "COMMIT" && isExpired) {
    const transitioned = await transitionReservation({
      orderId,
      fromStatus: "RESERVED",
      toStatus: "EXPIRED",
      session,
    });

    if (!transitioned) {
      throw new InventoryReservationError(
        "Reservation state changed concurrently",
        "RESERVATION_CONFLICT"
      );
    }

    await releaseItems(reservation.items, session);

    return {
      status: "EXPIRED",
      alreadyFinalized: false,
    };
  }

  const targetStatus =
    action === "COMMIT"
      ? "COMMITTED"
      : action === "RELEASE"
        ? "RELEASED"
        : "EXPIRED";

  const transitioned = await transitionReservation({
    orderId,
    fromStatus: "RESERVED",
    toStatus: targetStatus,
    session,
  });

  if (!transitioned) {
    throw new InventoryReservationError(
      "Reservation state changed concurrently",
      "RESERVATION_CONFLICT"
    );
  }

  if (action === "COMMIT") {
    await commitItems(reservation.items, session);
  } else {
    await releaseItems(reservation.items, session);
  }

  return {
    status: targetStatus,
    alreadyFinalized: false,
  };
};

/**
 * Standalone reservation finalization.
 * Existing callers can continue using this API.
 */
export const finalizeReservation = async ({
  orderId,
  action,
}) => {
  const session = await mongoose.startSession();

  try {
    let result;

    await session.withTransaction(async () => {
      result = await finalizeReservationInSession({
        orderId,
        action,
        session,
      });
    });

    if (result && !result.alreadyFinalized) {
      await deleteCachePattern("products:*").catch(() => {});
    }

    return result;
  } finally {
    await session.endSession();
  }
};

export const commitReservation = (orderId) =>
  finalizeReservation({
    orderId,
    action: "COMMIT",
  });

export const releaseReservation = (orderId) =>
  finalizeReservation({
    orderId,
    action: "RELEASE",
  });

export const expireReservation = (orderId) =>
  finalizeReservation({
    orderId,
    action: "EXPIRE",
  });
