const mysql = require('mysql2/promise');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
const dynamoClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const TABLE_NAME = process.env.TABLE_NAME || 'carrito-cleanmarket';
const dbConfig = { host: process.env.DB_HOST, user: process.env.DB_USER || 'alumno', password: process.env.DB_PASS || 'alumno123', database: process.env.DB_NAME || 'cleanmarket', port: parseInt(process.env.DB_PORT) || 3306 };

exports.handler = async (event) => {
    console.log(`Procesando ${event.Records.length} mensaje(s) de SQS`);
    for (const record of event.Records) {
        try {
            const order = JSON.parse(record.body);
            console.log(`Procesando orden: ${order.orderId} para usuario: ${order.userId}`);

            const connection = await mysql.createConnection(dbConfig);
            await connection.execute('INSERT INTO ordenes (user_id, total, estado, items, processed_at) VALUES (?, ?, ?, ?, NOW())', [order.userId, order.total, 'procesado', JSON.stringify(order.items)]);
            await connection.end();
            console.log(`Orden ${order.orderId} guardada en MySQL`);

            const cartItems = await docClient.send(new QueryCommand({ TableName: TABLE_NAME, KeyConditionExpression: 'userId = :uid', ExpressionAttributeValues: { ':uid': order.userId } }));
            if (cartItems.Items && cartItems.Items.length > 0) {
                const deleteRequests = cartItems.Items.map(item => ({ DeleteRequest: { Key: { userId: item.userId, productId: item.productId } } }));
                for (let i = 0; i < deleteRequests.length; i += 25) {
                    await docClient.send(new BatchWriteCommand({ RequestItems: { [TABLE_NAME]: deleteRequests.slice(i, i + 25) } }));
                }
                console.log(`Carrito limpiado para usuario: ${order.userId}`);
            }
            console.log(`Orden ${order.orderId} procesada exitosamente`);
        } catch (error) { console.error(`Error: ${error.message}`); throw error; }
    }
    return { statusCode: 200, body: 'Ordenes procesadas' };
};

// 2026 - Disenador asignatura: Ignacio A. Pastenet M.
