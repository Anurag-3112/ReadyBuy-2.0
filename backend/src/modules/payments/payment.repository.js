import Payment from "./payment.model.js";


export const createPayment = (
    paymentData
) =>
    Payment.create(
        paymentData
    );


export const findPaymentByOrderId = (
    orderId,
    session = null
) => {
    let query = Payment.findOne({
        order: orderId,
    });

    if (session) {
        query = query.session(session);
    }

    return query;
};


export const findPaymentByGatewayOrderId = (
    gatewayOrderId
) =>
    Payment.findOne({
        gatewayOrderId,
    });


export const findPaymentByGatewayPaymentId = (
    gatewayPaymentId
) =>
    Payment.findOne({
        gatewayPaymentId,
    });


export const updatePayment = (
    paymentId,
    updateData
) =>
    Payment.findByIdAndUpdate(
        paymentId,
        updateData,
        {
            new: true,

            runValidators: true,
        }
    );



export const markPaymentAsPaid = (
    paymentId,
    {
        gatewayPaymentId,
        gatewaySignature,
        session = null,
    } = {}
) => {
    let query = Payment.findOneAndUpdate(
        {
            _id: paymentId,
            status: {
                $in: ["PENDING", "CREATED", "AUTHORIZED"],
            },
        },
        {
            $set: {
                status: "PAID",
                ...(gatewayPaymentId && {
                    gatewayPaymentId,
                }),
                ...(gatewaySignature && {
                    gatewaySignature,
                }),
                paidAt: new Date(),
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );

    if (session) {
        query = query.session(session);
    }

    return query;
};

export const markPaymentAsRefunded = ({
    paymentId,
    refundedAt,
    session,
}) => {
    return Payment.findOneAndUpdate(
        {
            _id: paymentId,
            status: "PAID",
        },
        {
            $set: {
                status: "REFUNDED",
                refundedAt,
            },
        },
        {
            session,
            returnDocument: "after",
            runValidators: true,
        }
    );
};