
import Reservation from "./reservation.model.js";

export const createReservation = async (
    reservationData,
    session = null
) => {
    const options = session ? { session } : {};

    const [reservation] = await Reservation.create(
        [reservationData],
        options
    );

    return reservation;
};

export const findReservationByOrderId = async (
    orderId,
    session = null
) => {
    return Reservation.findOne({ order: orderId })
        .session(session);
};

export const transitionReservation = async ({
    orderId,
    fromStatus = "RESERVED",
    toStatus,
    session,
}) => {
    if (!session) {
        throw new Error(
            "A MongoDB session is required for reservation transitions"
        );
    }

    if (!["COMMITTED", "RELEASED", "EXPIRED"].includes(toStatus)) {
        throw new Error("Invalid reservation target status");
    }

    const now = new Date();

    const update = {
        status: toStatus,
    };

    if (toStatus === "COMMITTED") {
        update.committedAt = now;
    } else {
        update.releasedAt = now;
    }

    return Reservation.findOneAndUpdate(
        {
            order: orderId,
            status: fromStatus,
        },
        { $set: update },
        {
            returnDocument: "after",
            runValidators: true,
            session,
        }
    );
};
